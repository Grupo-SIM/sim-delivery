import { beforeEach, describe, expect, test } from "bun:test";
import {
	CreateProduct,
	DeleteProduct,
	ListProducts,
	ProductOptions,
	UpdateProduct,
	UpdateProductAvailability,
	UpdateProductsAvailability,
} from "../../src/modules/products/useCases";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

type Company = Awaited<ReturnType<typeof create.company>>;
type Unit = Awaited<ReturnType<typeof create.unit>>;
type Product = Awaited<ReturnType<typeof create.product>>;

let company: Company;
let other: Company;
beforeEach(async () => {
	company = await create.company();
	other = await create.company();
});

const category = (owner: Company, name = "Bebidas") =>
	prisma.category.create({ data: { companyId: owner.id, name } });
const tag = (owner: Company, name = "Novidade") => prisma.tag.create({ data: { companyId: owner.id, name } });
const find = (id: string) =>
	prisma.product.findUnique({ include: { categories: true, tags: true, unitProducts: true }, where: { id } });

describe("creating a product", () => {
	const useCase = new CreateProduct(prisma);

	test("without chosen units it is on sale in every unit of the company, and only there", async () => {
		const units = [await create.unit(company), await create.unit(company)];
		await create.unit(other);
		const created = await useCase.execute(company.id, { title: "Pão de Queijo" });
		expect(created).toMatchObject({ basePriceCents: 0, categories: [], slug: "pao-de-queijo", tags: [] });
		expect(created.unitAvailability.map(row => row.unitId).sort()).toEqual(units.map(unit => unit.id).sort());
		expect((await find(created.id))?.companyId).toBe(company.id);
	});

	test("with chosen units, categories and tags it gets exactly those", async () => {
		const chosen = await create.unit(company);
		await create.unit(company);
		const [drinks, news] = [await category(company), await tag(company)];
		const created = await useCase.execute(company.id, {
			basePriceCents: 990,
			categoryIds: [drinks.id],
			tagIds: [news.id],
			title: "Suco",
			unitIds: [chosen.id],
		});
		expect(created).toMatchObject({
			basePriceCents: 990,
			categories: [{ id: drinks.id }],
			tags: [{ id: news.id }],
			unitAvailability: [{ available: true, unitId: chosen.id }],
		});
		expect((await useCase.execute(company.id, { title: "Oculto", unitIds: [] })).unitAvailability).toEqual(
			[],
		);
	});

	test("units, categories and tags of another company are refused and nothing is saved", async () => {
		const unitIds = [(await create.unit(company)).id, (await create.unit(other)).id];
		const categoryIds = [(await category(company)).id, (await category(other)).id];
		const tagIds = [(await tag(company)).id, (await tag(other)).id];
		await expect(useCase.execute(company.id, { title: "X", unitIds })).rejects.toMatchObject({
			message: "PRODUCT_NOT_FOUND",
		});
		await expect(useCase.execute(company.id, { categoryIds, title: "X" })).rejects.toMatchObject({
			message: "CATEGORY_NOT_FOUND",
		});
		await expect(useCase.execute(company.id, { tagIds, title: "X" })).rejects.toMatchObject({
			message: "TAG_NOT_FOUND",
		});
		await expect(useCase.execute(null, { title: "X" })).rejects.toMatchObject({ message: "NO_COMPANY" });
		expect(await prisma.product.count({ where: { companyId: company.id } })).toBe(0);
	});

	test("a repeated title is refused in the same company and free in another one", async () => {
		await useCase.execute(company.id, { title: "Açaí" });
		await expect(useCase.execute(company.id, { title: "acai" })).rejects.toMatchObject({
			message: "PRODUCT_ALREADY_EXISTS",
		});
		expect((await useCase.execute(other.id, { title: "Açaí" })).slug).toBe("acai");
	});

	test("a failure that is not a repeated title is not disguised as one", async () => {
		const missing = await create.company();
		await prisma.company.delete({ where: { id: missing.id } });
		await expect(useCase.execute(missing.id, { title: "X" })).rejects.toMatchObject({ code: "P2003" });
	});
});

describe("editing a product", () => {
	const useCase = new UpdateProduct(prisma);

	test("changing the title changes the address, and the omitted fields stay", async () => {
		const [drinks, news] = [await category(company), await tag(company)];
		const product = await create.product(company, { basePriceCents: 700 });
		await useCase.execute(company.id, product.id, { categoryIds: [drinks.id], tagIds: [news.id] });
		const updated = await useCase.execute(company.id, product.id, { title: "Bolo de Rolo" });
		expect(updated).toMatchObject({
			basePriceCents: 700,
			categories: [{ id: drinks.id }],
			slug: "bolo-de-rolo",
			tags: [{ id: news.id }],
			title: "Bolo de Rolo",
		});
		const priced = await useCase.execute(company.id, product.id, { basePriceCents: 800 });
		expect(priced).toMatchObject({ basePriceCents: 800, slug: "bolo-de-rolo" });
	});

	test("categories and tags are replaced, and an empty list removes all", async () => {
		const [a, b] = [await category(company, "A"), await category(company, "B")];
		const [c, d] = [await tag(company, "C"), await tag(company, "D")];
		const product = await create.product(company);
		await useCase.execute(company.id, product.id, { categoryIds: [a.id], tagIds: [c.id] });
		expect(
			await useCase.execute(company.id, product.id, { categoryIds: [b.id], tagIds: [d.id] }),
		).toMatchObject({
			categories: [{ name: "B" }],
			tags: [{ name: "D" }],
		});
		expect(await useCase.execute(company.id, product.id, { categoryIds: [], tagIds: [] })).toMatchObject({
			categories: [],
			tags: [],
		});
	});

	test("nothing of another company is edited or linked", async () => {
		const product = await create.product(company);
		const categoryIds = [(await category(other)).id];
		const tagIds = [(await tag(other)).id];
		await expect(useCase.execute(other.id, product.id, { title: "Invadido" })).rejects.toMatchObject({
			message: "PRODUCT_NOT_FOUND",
		});
		await expect(useCase.execute(company.id, product.id, { categoryIds, title: "X" })).rejects.toMatchObject({
			message: "CATEGORY_NOT_FOUND",
		});
		// The platform administrator also cannot mix companies.
		await expect(useCase.execute(null, product.id, { tagIds, title: "X" })).rejects.toMatchObject({
			message: "TAG_NOT_FOUND",
		});
		expect(await find(product.id)).toMatchObject({ categories: [], tags: [], title: product.title });
	});

	test("taking the title of another product of the company is refused and nothing changes", async () => {
		const drinks = await category(company);
		await new CreateProduct(prisma).execute(company.id, { title: "Açaí" });
		const product = await create.product(company);
		await expect(
			useCase.execute(company.id, product.id, { categoryIds: [drinks.id], title: "Acaí" }),
		).rejects.toMatchObject({ message: "PRODUCT_ALREADY_EXISTS" });
		expect(await find(product.id)).toMatchObject({ categories: [], title: product.title });
	});

	test("a failure that is not a repeated title is not disguised as one", async () => {
		const product = await create.product(company);
		await expect(useCase.execute(company.id, product.id, { basePriceCents: 2 ** 40 })).rejects.toMatchObject({
			code: "P2020",
		});
		expect((await find(product.id))?.basePriceCents).toBe(1000);
	});
});

test("a product is deleted by its company or the platform, never by another company", async () => {
	const useCase = new DeleteProduct(prisma);
	const [first, second] = [await create.product(company), await create.product(company)];
	await expect(useCase.execute(other.id, first.id)).rejects.toMatchObject({ message: "PRODUCT_NOT_FOUND" });
	expect(await find(first.id)).not.toBeNull();
	await useCase.execute(company.id, first.id);
	await useCase.execute(null, second.id);
	expect(await prisma.product.count({ where: { companyId: company.id } })).toBe(0);
});

describe("listing and pausing products", () => {
	let north: Unit;
	let south: Unit;
	let both: Product;
	let onlySouth: Product;
	let foreign: Product;
	beforeEach(async () => {
		north = await create.unit(company);
		south = await create.unit(company);
		both = await create.product(company, { title: "A", units: [north, south] });
		onlySouth = await create.product(company, { title: "B", units: [south] });
		foreign = await create.product(other, { units: [await create.unit(other)] });
	});
	/** Whether each association is on sale: A north, A south, B south, other company. */
	const onSale = async () => {
		const rows = await prisma.unitProduct.findMany();
		return [...both.unitProducts, ...onlySouth.unitProducts, ...foreign.unitProducts].map(
			({ id }) => rows.find(row => row.id === id)?.available,
		);
	};

	test("the owner sees the whole catalog by title, with option groups in order", async () => {
		await prisma.optionGroup.create({
			data: { maxSelect: 1, name: "Segundo", priceRule: "sum", productId: both.id, sortOrder: 1 },
		});
		await prisma.optionGroup.create({
			data: {
				maxSelect: 1,
				name: "Primeiro",
				options: { create: [{ name: "P" }, { name: "G" }] },
				priceRule: "sum",
				productId: both.id,
				sortOrder: 0,
			},
		});
		const listed = await new ListProducts(prisma).execute(company.id, "owner", "any");
		expect(listed.map(row => [row.title, row.unitAvailability.length])).toEqual([
			["A", 2],
			["B", 1],
		]);
		expect(listed[0]).toMatchObject({
			optionGroupCount: 2,
			optionGroups: [
				{ name: "Primeiro", optionCount: 2 },
				{ name: "Segundo", optionCount: 0 },
			],
		});
	});

	test("unit staff see only what their units sell, and the availability there", async () => {
		const attendant = await create.staff(company, "attendant", { units: [north] });
		const listed = await new ListProducts(prisma).execute(company.id, "attendant", attendant.id);
		expect(listed.map(row => [row.title, row.unitAvailability.map(item => item.unitId)])).toEqual([
			["A", [north.id]],
		]);
	});

	test("the platform administrator lists every company", async () => {
		const ids = (await new ListProducts(prisma).execute(null, "superAdmin")).map(row => row.id);
		expect(ids).toEqual(expect.arrayContaining([both.id, foreign.id]));
	});

	test("pausing a product reaches the permitted units only", async () => {
		const useCase = new UpdateProductAvailability(prisma);
		expect(await useCase.execute(other.id, both.id, { available: false })).toEqual({ updatedCount: 0 });
		expect(await useCase.execute(company.id, both.id, { available: false }, [north.id])).toEqual({
			updatedCount: 1,
		});
		expect(await onSale()).toEqual([false, true, true, true]);
		expect(await useCase.execute(company.id, both.id, { available: false })).toEqual({ updatedCount: 2 });
		expect(await onSale()).toEqual([false, false, true, true]);
		await useCase.execute(null, foreign.id, { available: false });
		expect(await onSale()).toEqual([false, false, true, false]);
	});

	test("pausing in bulk follows the category, the tag and the permitted units", async () => {
		const useCase = new UpdateProductsAvailability(prisma);
		const [drinks, news] = [await category(company), await tag(company)];
		await prisma.productCategory.create({ data: { categoryId: drinks.id, productId: both.id } });
		await prisma.productTag.create({ data: { productId: onlySouth.id, tagId: news.id } });

		await useCase.execute(company.id, { available: false, categoryId: drinks.id }, [south.id]);
		expect(await onSale()).toEqual([true, false, true, true]);
		await useCase.execute(company.id, { available: false, tagId: news.id });
		expect(await onSale()).toEqual([true, false, false, true]);
		// Both filters together: no product has the category and the tag.
		expect(
			await useCase.execute(company.id, { available: true, categoryId: drinks.id, tagId: news.id }),
		).toEqual({ updatedCount: 0 });
		await useCase.execute(company.id, { available: true });
		expect(await onSale()).toEqual([true, true, true, true]);
		await useCase.execute(company.id, { available: false });
		expect(await onSale()).toEqual([false, false, false, true]);
		await useCase.execute(null, { available: false });
		expect(await onSale()).toEqual([false, false, false, false]);
	});

	test("pausing in bulk follows the category and tag each unit actually sees", async () => {
		const useCase = new UpdateProductsAvailability(prisma);
		const [drinks, news] = [await category(company), await tag(company)];
		const [inherits, removed, added] = await Promise.all(
			["inherits", "removed", "added"].map(title => create.product(company, { title, units: [south] })),
		);
		const [tagInherits, tagRemoved, tagAdded] = await Promise.all(
			["tagInherits", "tagRemoved", "tagAdded"].map(title =>
				create.product(company, { title, units: [south] }),
			),
		);
		await prisma.productCategory.createMany({
			data: [inherits!, removed!].map(product => ({ categoryId: drinks.id, productId: product.id })),
		});
		await prisma.productTag.createMany({
			data: [tagInherits!, tagRemoved!].map(product => ({ productId: product.id, tagId: news.id })),
		});
		await prisma.unitProduct.update({
			data: { categoriesOverridden: true },
			where: { id: removed!.unitProducts[0]!.id },
		});
		await prisma.unitProduct.update({
			data: { categories: { create: { categoryId: drinks.id } }, categoriesOverridden: true },
			where: { id: added!.unitProducts[0]!.id },
		});
		await prisma.unitProduct.update({
			data: { tagsOverridden: true },
			where: { id: tagRemoved!.unitProducts[0]!.id },
		});
		await prisma.unitProduct.update({
			data: { tags: { create: { tagId: news.id } }, tagsOverridden: true },
			where: { id: tagAdded!.unitProducts[0]!.id },
		});
		const rows = [inherits!, removed!, added!, tagInherits!, tagRemoved!, tagAdded!].map(
			product => product.unitProducts[0]!.id,
		);
		const paused = async () =>
			(await prisma.unitProduct.findMany({ orderBy: { id: "asc" }, where: { id: { in: rows } } }))
				.filter(row => !row.available)
				.map(row => row.id)
				.sort();

		await useCase.execute(company.id, { available: false, categoryId: drinks.id });
		expect(await paused()).toEqual([inherits!.unitProducts[0]!.id, added!.unitProducts[0]!.id].sort());
		await useCase.execute(company.id, { available: true });
		await useCase.execute(company.id, { available: false, tagId: news.id });
		expect(await paused()).toEqual([tagInherits!.unitProducts[0]!.id, tagAdded!.unitProducts[0]!.id].sort());
	});
});

describe("options", () => {
	const options = new ProductOptions(prisma);
	let product: Product;
	let unit: Unit;
	beforeEach(async () => {
		unit = await create.unit(company);
		product = await create.product(company, { units: [unit] });
	});
	const group = async (owner = product, name = "Sabores", names = ["Queijo", "Bacon"]) =>
		prisma.optionGroup.create({
			data: {
				maxSelect: 2,
				name,
				options: {
					create: names.map((each, sortOrder) => ({ name: each, priceDeltaCents: 100, sortOrder })),
				},
				priceRule: "sum",
				productId: owner.id,
			},
			include: { options: { orderBy: { sortOrder: "asc" } } },
		});
	const saved = () =>
		prisma.optionGroup.findMany({
			include: { options: { orderBy: { sortOrder: "asc" } } },
			orderBy: { sortOrder: "asc" },
			where: { productId: product.id },
		});

	test("another company neither sees nor changes the options of a product", async () => {
		const existing = await group();
		const optionId = existing.options[0]!.id;
		const before = await saved();
		const attempts = [
			() => options.list(other.id, product.id),
			() => options.setAvailability(other.id, product.id, optionId, { available: false }),
			() => options.createGroup(other.id, product.id, { name: "X", priceRule: "sum" }),
			() => options.updateGroup(other.id, product.id, existing.id, { name: "X" }),
			() =>
				options.copyGroup(other.id, product.id, { sourceGroupId: existing.id, sourceProductId: product.id }),
			() => options.deleteGroup(other.id, product.id, existing.id),
			() => options.createOption(other.id, product.id, existing.id, { name: "X", priceDeltaCents: 0 }),
			() => options.updateOption(other.id, product.id, existing.id, optionId, { name: "X" }),
			() => options.deleteOption(other.id, product.id, existing.id, optionId),
			() => options.save(other.id, product.id, { groups: [] }),
		];
		for (const attempt of attempts)
			await expect(attempt()).rejects.toMatchObject({ message: "PRODUCT_NOT_FOUND" });
		expect(await saved()).toEqual(before);
	});

	test("a group or option of another product is refused", async () => {
		const elsewhere = await group(await create.product(company));
		const own = await group();
		const foreignOption = elsewhere.options[0]!.id;
		const attempts = [
			() => options.updateGroup(company.id, product.id, elsewhere.id, { name: "X" }),
			() => options.deleteGroup(company.id, product.id, elsewhere.id),
			() => options.createOption(company.id, product.id, elsewhere.id, { name: "X", priceDeltaCents: 0 }),
			() => options.updateOption(company.id, product.id, own.id, foreignOption, { name: "X" }),
			() => options.deleteOption(company.id, product.id, own.id, foreignOption),
			() => options.setAvailability(company.id, product.id, foreignOption, { available: false }),
		];
		for (const attempt of attempts)
			await expect(attempt()).rejects.toMatchObject({ message: "INVALID_OPTION_GROUP" });
		expect(
			await prisma.optionGroup.findUnique({
				include: { options: { orderBy: { sortOrder: "asc" } } },
				where: { id: elsewhere.id },
			}),
		).toEqual(elsewhere);
	});

	test("groups and options are created, edited and deleted", async () => {
		const created = await options.createGroup(company.id, product.id, {
			maxSelect: null,
			name: "Adicionais",
			priceRule: "highest",
		});
		expect(created).toMatchObject({ maxSelect: null, priceRule: "highest", productId: product.id });
		await options.updateGroup(company.id, product.id, created.id, { required: true });
		const option = await options.createOption(company.id, product.id, created.id, {
			name: "Queijo",
			priceDeltaCents: 300,
		});
		await options.updateOption(company.id, product.id, created.id, option.id, { priceDeltaCents: 350 });
		expect(await options.list(company.id, product.id)).toMatchObject([
			{ name: "Adicionais", options: [{ name: "Queijo", priceDeltaCents: 350 }], required: true },
		]);
		await options.deleteOption(company.id, product.id, created.id, option.id);
		expect(await saved()).toMatchObject([{ options: [] }]);
		// The platform administrator reaches products of any company.
		await options.deleteGroup(null, product.id, created.id);
		expect(await saved()).toEqual([]);
	});

	test("an option paused in one unit stays available in the others", async () => {
		const second = await create.unit(company);
		await prisma.unitProduct.create({ data: { productId: product.id, unitId: second.id } });
		const optionId = (await group()).options[0]!.id;
		const shown = async (unitId?: string) =>
			(await options.list(company.id, product.id, unitId))[0]!.options.map(option => option.available);

		await options.setAvailability(company.id, product.id, optionId, { available: false, unitId: unit.id });
		expect([await shown(unit.id), await shown(second.id), await shown()]).toEqual([
			[false, true],
			[true, true],
			[true, true],
		]);
		await options.setAvailability(company.id, product.id, optionId, { available: true, unitId: unit.id });
		expect(await shown(unit.id)).toEqual([true, true]);
		// Everywhere: units without their own choice follow it.
		expect(await options.setAvailability(null, product.id, optionId, { available: false })).toEqual({
			available: false,
		});
		expect([await shown(unit.id), await shown(second.id)]).toEqual([
			[true, true],
			[false, true],
		]);
	});

	test("an option is not paused in a unit that does not sell the product or is of another company", async () => {
		const optionId = (await group()).options[0]!.id;
		for (const unitId of [(await create.unit(company)).id, (await create.unit(other)).id])
			await expect(
				options.setAvailability(company.id, product.id, optionId, { available: false, unitId }),
			).rejects.toMatchObject({ message: "PRODUCT_NOT_FOUND" });
		await options.setAvailability(null, product.id, optionId, { available: false, unitId: unit.id });
		expect(await prisma.unitProductOptionOverride.findMany({ where: { optionId } })).toMatchObject([
			{ available: false, unitProductId: product.unitProducts[0]!.id },
		]);
	});

	test("copying a group takes its options and puts it last", async () => {
		const source = await create.product(company);
		const original = await group(source, "Coberturas");
		const body = { sourceGroupId: original.id, sourceProductId: source.id };
		const first = await options.copyGroup(company.id, product.id, body);
		expect(first).toMatchObject({
			maxSelect: 2,
			name: "Coberturas",
			options: [{ name: "Queijo", priceDeltaCents: 100 }, { name: "Bacon" }],
			sortOrder: 0,
		});
		expect((await options.copyGroup(company.id, product.id, body)).sortOrder).toBe(1);
		expect(await prisma.option.count({ where: { groupId: original.id } })).toBe(2);
	});

	test("a group of another company is not copied, not even by the platform administrator", async () => {
		const source = await create.product(other);
		const foreign = await group(source);
		const body = { sourceGroupId: foreign.id, sourceProductId: source.id };
		await expect(options.copyGroup(company.id, product.id, body)).rejects.toMatchObject({
			message: "INVALID_OPTION_GROUP",
		});
		await expect(options.copyGroup(null, product.id, body)).rejects.toMatchObject({
			message: "INVALID_OPTION_GROUP",
		});
		expect(await saved()).toEqual([]);
	});

	test("saving makes the product match the submitted list", async () => {
		const [kept, removed] = [await group(), await group(product, "Removido")];
		const [queijo, bacon] = kept.options;
		await prisma.option.update({
			data: { description: "Coalho", imageUrl: "https://cdn.test/q.png", maxPerItem: 3 },
			where: { id: queijo!.id },
		});
		const result = await options.save(company.id, product.id, {
			groups: [
				{
					id: kept.id,
					maxSelect: 3,
					name: "Recheios",
					options: [
						// Omitted fields keep the stored value; bacon is gone and milho is new.
						{ id: queijo!.id, name: "Queijo coalho", priceDeltaCents: 250 },
						{ name: "Milho", priceDeltaCents: 50, sortOrder: 5 },
					],
					priceRule: "sum",
					sortOrder: 1,
				},
				{
					name: "Tamanho",
					options: [{ name: "Grande", priceDeltaCents: 500 }],
					priceRule: "highest",
					required: true,
					sortOrder: 0,
				},
			],
		});
		expect(result).toEqual(await saved());
		expect(result).toMatchObject([
			{ name: "Tamanho", options: [{ name: "Grande", priceDeltaCents: 500 }], required: true },
			{
				id: kept.id,
				maxSelect: 3,
				name: "Recheios",
				options: [
					{
						available: true,
						description: "Coalho",
						id: queijo!.id,
						imageUrl: "https://cdn.test/q.png",
						maxPerItem: 3,
						name: "Queijo coalho",
						priceDeltaCents: 250,
						sortOrder: 0,
					},
					{ name: "Milho", priceDeltaCents: 50 },
				],
			},
		]);
		expect(await prisma.option.count({ where: { id: bacon!.id } })).toBe(0);
		expect(await prisma.optionGroup.count({ where: { id: removed.id } })).toBe(0);
	});

	test("null clears the image and the limit, and every field can change", async () => {
		const existing = await group(product, "Sabores", ["Queijo"]);
		const optionId = existing.options[0]!.id;
		const save = (option: object) =>
			options.save(company.id, product.id, {
				groups: [
					{
						id: existing.id,
						name: "Sabores",
						options: [{ id: optionId, name: "Queijo", priceDeltaCents: 100, ...option }],
						priceRule: "sum",
					},
				],
			});
		const everything = {
			available: false,
			description: "Novo",
			imageUrl: "https://cdn.test/n.png",
			maxPerItem: 4,
			name: "Minas",
			priceDeltaCents: 0,
			sortOrder: 9,
		};
		// One at a time: a change in any single field is enough to save the option.
		for (const [field, value] of Object.entries(everything)) {
			await save({});
			expect((await save({ [field]: value }))[0]!.options).toMatchObject([{ [field]: value }]);
		}
		expect((await save(everything))[0]!.options).toMatchObject([everything]);
		expect((await save({ imageUrl: null, maxPerItem: null }))[0]!.options).toMatchObject([
			{ available: false, description: "Novo", imageUrl: null, maxPerItem: null, sortOrder: 9 },
		]);
	});

	test("an unchanged option is not rewritten", async () => {
		const existing = await group(product, "Sabores", ["Queijo"]);
		const { id, updatedAt } = existing.options[0]!;
		await options.save(company.id, product.id, {
			groups: [
				{
					id: existing.id,
					name: "Sabores",
					options: [{ id, name: "Queijo", priceDeltaCents: 100 }],
					priceRule: "sum",
				},
			],
		});
		expect((await saved())[0]!.options[0]!.updatedAt).toEqual(updatedAt);
	});

	test("saving with a group or option of another product changes nothing", async () => {
		const own = await group();
		const elsewhere = await group(await create.product(company));
		const before = await saved();
		const base = { name: "X", priceRule: "sum" as const };
		for (const submitted of [
			{ ...base, id: elsewhere.id, options: [] },
			{ ...base, id: own.id, options: [{ id: elsewhere.options[0]!.id, name: "X", priceDeltaCents: 0 }] },
		])
			await expect(options.save(company.id, product.id, { groups: [submitted] })).rejects.toMatchObject({
				message: "INVALID_OPTION_GROUP",
			});
		expect(await saved()).toEqual(before);
	});

	test("when part of the save fails, the previous options are all kept", async () => {
		await group();
		const before = await saved();
		await expect(
			options.save(company.id, product.id, {
				groups: [
					// Above what the price column holds: the new group fails while the old one would be removed.
					{ name: "Novo", options: [{ name: "Caro", priceDeltaCents: 2 ** 40 }], priceRule: "sum" },
				],
			}),
		).rejects.toThrow();
		expect(await saved()).toEqual(before);
	});
});
