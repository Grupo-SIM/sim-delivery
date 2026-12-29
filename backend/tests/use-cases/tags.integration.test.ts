import { describe, expect, test } from "bun:test";
import { CreateTag, DeleteTag, ListTags, UpdateTag } from "../../src/modules/tags/useCases";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

const tag = (company: { id: string }, name: string) =>
	prisma.tag.create({ data: { companyId: company.id, name } });
const find = (id: string) => prisma.tag.findUnique({ where: { id } });

describe("tags", () => {
	test("a tag belongs to the company that created it", async () => {
		const company = await create.company();
		const created = await new CreateTag(prisma).execute(company.id, { color: "#22c55e", name: "Novidade" });
		expect(created).toMatchObject({ color: "#22c55e", name: "Novidade", products: [] });
		expect(await find(created.id)).toMatchObject({ companyId: company.id, name: "Novidade" });
	});

	test("an account without a company creates no tag", async () => {
		const before = await prisma.tag.count();
		await expect(new CreateTag(prisma).execute(null, { color: "#000000", name: "X" })).rejects.toMatchObject({
			message: "NO_COMPANY",
		});
		expect(await prisma.tag.count()).toBe(before);
	});

	test("editing works in the own company and is refused for another one", async () => {
		const [company, other] = [await create.company(), await create.company()];
		const news = await tag(company, "Novidade");
		const useCase = new UpdateTag(prisma);

		await expect(useCase.execute(other.id, news.id, { name: "Invadida" })).rejects.toMatchObject({
			message: "TAG_NOT_FOUND",
		});
		expect(await find(news.id)).toMatchObject({ name: "Novidade" });
		await useCase.execute(company.id, news.id, { name: "Promoção" });
		expect(await find(news.id)).toMatchObject({ name: "Promoção" });
		await useCase.execute(null, news.id, { name: "Plataforma" });
		expect(await find(news.id)).toMatchObject({ name: "Plataforma" });
	});

	test("deleting a tag keeps its products and is refused for another company", async () => {
		const [company, other] = [await create.company(), await create.company()];
		const [first, second] = [await tag(company, "A"), await tag(company, "B")];
		const product = await create.product(company);
		await prisma.productTag.create({ data: { productId: product.id, tagId: first.id } });
		const useCase = new DeleteTag(prisma);

		await expect(useCase.execute(other.id, first.id)).rejects.toMatchObject({ message: "TAG_NOT_FOUND" });
		expect(await find(first.id)).not.toBeNull();
		await useCase.execute(company.id, first.id);
		expect(await find(first.id)).toBeNull();
		expect(await prisma.product.count({ where: { id: product.id } })).toBe(1);
		await useCase.execute(null, second.id);
		expect(await find(second.id)).toBeNull();
	});

	describe("listing", async () => {
		const [company, other] = [await create.company(), await create.company()];
		const [north, south] = [await create.unit(company), await create.unit(company)];
		const [inNorth, inSouth] = [
			await create.product(company, { title: "Norte", units: [north] }),
			await create.product(company, { title: "Sul", units: [south] }),
		];
		const shared = await tag(company, "Todas");
		const onlySouth = await tag(company, "Só sul");
		await tag(company, "Avulsa");
		const foreign = await tag(other, "Alheia");
		await prisma.productTag.createMany({
			data: [
				{ productId: inNorth.id, tagId: shared.id },
				{ productId: inSouth.id, tagId: shared.id },
				{ productId: inSouth.id, tagId: onlySouth.id },
			],
		});
		const manager = await create.staff(company, "manager", { units: [north] });
		const list = new ListTags(prisma);
		const names = (rows: Awaited<ReturnType<typeof list.execute>>) =>
			rows.map(row => [row.name, row.products.map(product => product.title).sort()]);

		test("the owner sees every tag of the company by name", async () => {
			const everything = [
				["Avulsa", []],
				["Só sul", ["Sul"]],
				["Todas", ["Norte", "Sul"]],
			];
			expect(names(await list.execute(company.id, "owner", "any"))).toEqual(everything);
			expect(names(await list.execute(company.id))).toEqual(everything);
		});

		test("unit staff only see tags and products of their units", async () => {
			expect(names(await list.execute(company.id, "manager", manager.id))).toEqual([["Todas", ["Norte"]]]);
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
			expect(ids).toEqual(expect.arrayContaining([shared.id, foreign.id]));
		});
	});
});
