import { describe, expect, test } from "bun:test";
import {
	CreateCategory,
	DeleteCategory,
	ListCategories,
	ReorderCategories,
	UpdateCategory,
} from "../../src/modules/categories/useCases";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

const category = (company: { id: string }, name: string, position = 0) =>
	prisma.category.create({ data: { companyId: company.id, name, position } });
const link = (categoryId: string, ...productIds: string[]) =>
	prisma.productCategory.createMany({ data: productIds.map(productId => ({ categoryId, productId })) });
const find = (id: string) => prisma.category.findUnique({ where: { id } });

describe("categories", () => {
	test("a new category goes to the end of its own company's menu", async () => {
		const [company, other] = [await create.company(), await create.company()];
		await category(other, "Alheia", 40);
		const useCase = new CreateCategory(prisma);

		expect(await useCase.execute(company.id, { name: "Bebidas" })).toMatchObject({
			companyId: company.id,
			position: 0,
			products: [],
		});
		await category(company, "Promoções", 7);
		const last = await useCase.execute(company.id, { name: "Doces" });
		expect(last.position).toBe(8);
		expect(await find(last.id)).toMatchObject({ companyId: company.id, name: "Doces", position: 8 });
	});

	test("an account without a company neither creates nor reorders", async () => {
		const before = await prisma.category.count();
		await expect(new CreateCategory(prisma).execute(null, { name: "Bebidas" })).rejects.toMatchObject({
			message: "NO_COMPANY",
		});
		await expect(new ReorderCategories(prisma).execute(null, [])).rejects.toMatchObject({
			message: "NO_COMPANY",
		});
		expect(await prisma.category.count()).toBe(before);
	});

	test("renaming works in the own company and is refused for another one", async () => {
		const [company, other] = [await create.company(), await create.company()];
		const drinks = await category(company, "Bebidas");
		const useCase = new UpdateCategory(prisma);

		await expect(useCase.execute(other.id, drinks.id, { name: "Invadida" })).rejects.toMatchObject({
			message: "CATEGORY_NOT_FOUND",
		});
		expect(await find(drinks.id)).toMatchObject({ name: "Bebidas" });
		expect(await useCase.execute(company.id, drinks.id, { name: "Sucos" })).toMatchObject({ name: "Sucos" });
		expect(await find(drinks.id)).toMatchObject({ name: "Sucos" });
		// The platform administrator has no company and reaches all of them.
		await useCase.execute(null, drinks.id, { name: "Refrigerantes" });
		expect(await find(drinks.id)).toMatchObject({ name: "Refrigerantes" });
	});

	test("deleting a category keeps its products and is refused for another company", async () => {
		const [company, other] = [await create.company(), await create.company()];
		const [first, second] = [await category(company, "Bebidas"), await category(company, "Doces")];
		const product = await create.product(company);
		await link(first.id, product.id);
		const useCase = new DeleteCategory(prisma);

		await expect(useCase.execute(other.id, first.id)).rejects.toMatchObject({
			message: "CATEGORY_NOT_FOUND",
		});
		expect(await find(first.id)).not.toBeNull();
		await useCase.execute(company.id, first.id);
		expect(await find(first.id)).toBeNull();
		expect(await prisma.product.count({ where: { id: product.id } })).toBe(1);
		await useCase.execute(null, second.id);
		expect(await find(second.id)).toBeNull();
	});

	test("the new order is saved and returned", async () => {
		const company = await create.company();
		const [a, b, c] = [
			await category(company, "A", 0),
			await category(company, "B", 1),
			await category(company, "C", 2),
		];
		const listed = await new ReorderCategories(prisma).execute(company.id, [c.id, a.id, b.id]);
		expect(listed.map(({ name, position }) => [name, position])).toEqual([
			["C", 0],
			["A", 1],
			["B", 2],
		]);
	});

	test("an order with another company's or a repeated category changes nothing", async () => {
		const [company, other] = [await create.company(), await create.company()];
		const [a, b] = [await category(company, "A", 0), await category(company, "B", 1)];
		const foreign = await category(other, "Alheia", 5);
		const useCase = new ReorderCategories(prisma);

		await expect(useCase.execute(company.id, [b.id, foreign.id, a.id])).rejects.toMatchObject({
			message: "CATEGORY_NOT_FOUND",
		});
		await expect(useCase.execute(company.id, [b.id, b.id])).rejects.toMatchObject({
			message: "CATEGORY_NOT_FOUND",
		});
		expect([await find(a.id), await find(b.id), await find(foreign.id)].map(row => row?.position)).toEqual([
			0, 1, 5,
		]);
	});

	describe("listing", async () => {
		const [company, other] = [await create.company(), await create.company()];
		const [north, south] = [await create.unit(company), await create.unit(company)];
		const [inNorth, inSouth] = [
			await create.product(company, { title: "Norte", units: [north] }),
			await create.product(company, { title: "Sul", units: [south] }),
		];
		const shared = await category(company, "Todas", 1);
		const onlySouth = await category(company, "Só sul", 0);
		const empty = await category(company, "Vazia", 2);
		const foreign = await category(other, "Alheia");
		await link(shared.id, inNorth.id, inSouth.id);
		await link(onlySouth.id, inSouth.id);
		const manager = await create.staff(company, "manager", { units: [north] });
		const list = new ListCategories(prisma);
		const names = (rows: Awaited<ReturnType<typeof list.execute>>) =>
			rows.map(row => [row.name, row.products.map(product => product.title).sort()]);

		test("the owner sees every category of the company in menu order, even empty ones", async () => {
			const everything = [
				["Só sul", ["Sul"]],
				["Todas", ["Norte", "Sul"]],
				["Vazia", []],
			];
			expect(names(await list.execute(company.id, "owner", "any"))).toEqual(everything);
			expect(names(await list.execute(company.id))).toEqual(everything);
		});

		test("unit staff only see categories and products of their units", async () => {
			expect(names(await list.execute(company.id, "manager", manager.id))).toEqual([["Todas", ["Norte"]]]);
			// Asking for a unit that is not theirs does not widen the scope.
			expect(await list.execute(company.id, "manager", manager.id, south.id)).toEqual([]);
		});

		test("the unit filter also narrows what the owner sees", async () => {
			expect(names(await list.execute(company.id, "owner", "any", south.id))).toEqual([
				["Só sul", ["Sul"]],
				["Todas", ["Sul"]],
			]);
		});

		test("the platform administrator sees every company", async () => {
			const ids = (await list.execute(null, "superAdmin")).map(row => row.id);
			expect(ids).toEqual(expect.arrayContaining([shared.id, empty.id, foreign.id]));
		});
	});
});
