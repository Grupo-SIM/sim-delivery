import { beforeEach, describe, expect, test } from "bun:test";
import {
	AssociateProduct,
	ListProductUnits,
	ListUnitProducts,
	RemoveUnitProduct,
	SetProductUnits,
	UpdateUnitProduct,
	UpdateUnitProductsAvailability,
} from "../../src/modules/unitProducts/useCases";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

let company: Awaited<ReturnType<typeof create.company>>;
let other: typeof company;
let unit: Awaited<ReturnType<typeof create.unit>>;
let foreignUnit: typeof unit;
beforeEach(async () => {
	company = await create.company();
	other = await create.company();
	unit = await create.unit(company);
	foreignUnit = await create.unit(other);
});

const category = (owner = company) =>
	prisma.category.create({ data: { companyId: owner.id, name: "Bebidas" } });
const tag = (owner = company) => prisma.tag.create({ data: { companyId: owner.id, name: "Novidade" } });
/** A product with one group of two options. */
async function withOptions(owner = company, units: { id: string }[] = []) {
	const product = await create.product(owner, { units });
	const group = await prisma.optionGroup.create({
		data: {
			maxSelect: 1,
			name: "Sabores",
			options: { create: [{ name: "Queijo" }, { name: "Bacon" }] },
			priceRule: "sum",
			productId: product.id,
		},
		include: { options: { orderBy: { name: "desc" } } },
	});
	return { group, options: group.options.map(option => option.id) as [string, string], product };
}
const inUnit = (unitId = unit.id) =>
	prisma.unitProduct.findMany({
		include: {
			additionalOptions: true,
			categories: true,
			excludedOptions: true,
			optionOverrides: true,
			tags: true,
		},
		where: { unitId },
	});
const tooExpensive = 2 ** 40;

describe("putting a product on sale in a unit", () => {
	const useCase = new AssociateProduct(prisma);

	test("without settings it inherits everything from the product", async () => {
		const product = await create.product(company);
		const created = await useCase.execute(company.id, unit.id, { productId: product.id });
		expect(created).toMatchObject({
			additionalOptions: [],
			available: true,
			categoriesOverridden: false,
			categoryIds: [],
			excludedOptionIds: [],
			optionOverrides: [],
			priceCentsOverride: null,
			tagIds: [],
			tagsOverridden: false,
		});
		// `null` also means inheriting.
		const second = await create.product(company);
		expect(
			await useCase.execute(company.id, unit.id, { categoryIds: null, productId: second.id, tagIds: null }),
		).toMatchObject({ categoriesOverridden: false, tagsOverridden: false });
	});

	test("the settings of the unit are saved, with defaults for its exclusive options", async () => {
		const { group, options, product } = await withOptions();
		const [drinks, news] = [await category(), await tag()];
		const created = await useCase.execute(company.id, unit.id, {
			additionalOptions: [{ groupId: group.id, name: "Da casa", priceDeltaCents: 200 }],
			categoryIds: [drinks.id],
			excludedOptionIds: [options[1]],
			optionOverrides: [{ name: "Coalho", optionId: options[0], priceDeltaCents: 50 }],
			priceCentsOverride: 1500,
			productId: product.id,
			tagIds: [news.id],
		});
		expect(created).toMatchObject({
			additionalOptions: [
				{
					available: true,
					description: "",
					groupId: group.id,
					imageUrl: null,
					maxPerItem: null,
					name: "Da casa",
					priceDeltaCents: 200,
					sortOrder: 0,
				},
			],
			categoriesOverridden: true,
			categoryIds: [drinks.id],
			excludedOptionIds: [options[1]],
			optionOverrides: [{ available: null, name: "Coalho", optionId: options[0], priceDeltaCents: 50 }],
			priceCentsOverride: 1500,
			tagIds: [news.id],
			tagsOverridden: true,
		});
		expect(await new ListUnitProducts(prisma).execute(company.id, unit.id)).toEqual([created]);
	});

	test("an empty list means no category and no tag in this unit", async () => {
		const product = await create.product(company);
		expect(
			await useCase.execute(company.id, unit.id, { categoryIds: [], productId: product.id, tagIds: [] }),
		).toMatchObject({ categoriesOverridden: true, tagsOverridden: true });
	});

	test("a product enters each unit only once", async () => {
		const product = await create.product(company, { units: [unit] });
		await expect(useCase.execute(company.id, unit.id, { productId: product.id })).rejects.toMatchObject({
			message: "UNIT_PRODUCT_EXISTS",
		});
		expect(await inUnit()).toHaveLength(1);
	});

	test("nothing of another company or product is accepted, and nothing is saved", async () => {
		const { group, options, product } = await withOptions();
		const productId = product.id;
		const foreign = await withOptions(other);
		const elsewhere = await withOptions();
		const extra = { name: "X", priceDeltaCents: 0 };
		const attempt = (data: object) => useCase.execute(company.id, unit.id, { productId, ...data });

		await expect(useCase.execute(null, unit.id, { productId })).rejects.toMatchObject({
			message: "UNIT_NOT_FOUND",
		});
		await expect(useCase.execute(company.id, foreignUnit.id, { productId })).rejects.toMatchObject({
			message: "UNIT_NOT_FOUND",
		});
		await expect(attempt({ productId: foreign.product.id })).rejects.toMatchObject({
			message: "PRODUCT_NOT_FOUND",
		});
		await expect(attempt({ categoryIds: [(await category(other)).id] })).rejects.toMatchObject({
			message: "CATEGORY_NOT_FOUND",
		});
		await expect(attempt({ tagIds: [(await tag(other)).id] })).rejects.toMatchObject({
			message: "TAG_NOT_FOUND",
		});
		for (const invalid of [
			{ excludedOptionIds: [options[0], elsewhere.options[0]] },
			{ optionOverrides: [{ optionId: foreign.options[0] }] },
			{ optionOverrides: [{ optionId: options[0] }, { name: "Repetida", optionId: options[0] }] },
			{ additionalOptions: [{ ...extra, groupId: elsewhere.group.id }] },
			{ additionalOptions: [{ ...extra, groupId: group.id, id: "nao-existe" }] },
		])
			await expect(attempt(invalid)).rejects.toMatchObject({ message: "INVALID_EXCLUDED_OPTION" });
		expect([...(await inUnit()), ...(await inUnit(foreignUnit.id))]).toEqual([]);
	});

	test("when an option cannot be saved, the product does not enter the unit without it", async () => {
		const { group, product } = await withOptions();
		await expect(
			useCase.execute(company.id, unit.id, {
				additionalOptions: [{ groupId: group.id, name: "Caro", priceDeltaCents: tooExpensive }],
				productId: product.id,
			}),
		).rejects.toThrow();
		expect(await inUnit()).toEqual([]);
	});
});

describe("changing a product in one unit", () => {
	const useCase = new UpdateUnitProduct(prisma);

	test("the unit's own settings never touch the product nor the other units", async () => {
		const second = await create.unit(company);
		const { group, options, product } = await withOptions(company, [unit, second]);
		const [drinks, news] = [await category(), await tag()];
		const before = await inUnit(second.id);
		const updated = await useCase.execute(company.id, unit.id, product.unitProducts[0]!.id, {
			additionalOptions: [
				{
					available: false,
					description: "Só aqui",
					groupId: group.id,
					imageUrl: "https://cdn.test/o.png",
					maxPerItem: 2,
					name: "Da casa",
					priceDeltaCents: 200,
					sortOrder: 3,
				},
			],
			available: false,
			categoryIds: [drinks.id],
			excludedOptionIds: [options[1]],
			optionOverrides: [{ optionId: options[0], priceDeltaCents: 70 }],
			priceCentsOverride: 1200,
			tagIds: [news.id],
			window: { availableFrom: "11:00", availableUntil: "14:00" },
		});
		expect(updated).toMatchObject({
			additionalOptions: [
				{ available: false, description: "Só aqui", maxPerItem: 2, name: "Da casa", sortOrder: 3 },
			],
			available: false,
			availableFrom: "11:00",
			availableUntil: "14:00",
			categoriesOverridden: true,
			categoryIds: [drinks.id],
			excludedOptionIds: [options[1]],
			optionOverrides: [{ optionId: options[0], priceDeltaCents: 70 }],
			priceCentsOverride: 1200,
			tagIds: [news.id],
			tagsOverridden: true,
			windowOverridden: true,
		});
		expect(await inUnit(second.id)).toEqual(before);
		expect(await prisma.product.findUnique({ where: { id: product.id } })).toMatchObject({
			basePriceCents: 1000,
		});
	});

	test("omitted settings stay, and each one can go back to what the product says", async () => {
		const { group, options, product } = await withOptions(company, [unit]);
		const id = product.unitProducts[0]!.id;
		const full = await useCase.execute(company.id, unit.id, id, {
			additionalOptions: [{ groupId: group.id, name: "Da casa", priceDeltaCents: 200 }],
			categoryIds: [(await category()).id],
			excludedOptionIds: [options[1]],
			optionOverrides: [{ name: "Coalho", optionId: options[0] }],
			tagIds: [(await tag()).id],
			window: {},
		});
		expect(full).toMatchObject({ availableFrom: null, availableUntil: null, windowOverridden: true });
		const { updatedAt: _, ...kept } = full;
		expect(await useCase.execute(company.id, unit.id, id, { stock: 5 })).toMatchObject({ ...kept, stock: 5 });

		expect(
			await useCase.execute(company.id, unit.id, id, {
				additionalOptions: [],
				categoryIds: null,
				excludedOptionIds: [],
				optionOverrides: [],
				tagIds: null,
				window: null,
			}),
		).toMatchObject({
			additionalOptions: [],
			categoriesOverridden: false,
			categoryIds: [],
			excludedOptionIds: [],
			optionOverrides: [],
			tagIds: [],
			tagsOverridden: false,
			windowOverridden: false,
		});
	});

	test("nothing of another company, unit or product is accepted", async () => {
		const { options, product } = await withOptions(company, [unit]);
		const id = product.unitProducts[0]!.id;
		const second = await create.unit(company);
		const before = await inUnit();
		const data = { available: false };
		await expect(useCase.execute(null, unit.id, id, data)).rejects.toMatchObject({
			message: "UNIT_NOT_FOUND",
		});
		await expect(useCase.execute(other.id, unit.id, id, data)).rejects.toMatchObject({
			message: "UNIT_NOT_FOUND",
		});
		await expect(useCase.execute(company.id, second.id, id, data)).rejects.toMatchObject({
			message: "UNIT_PRODUCT_NOT_FOUND",
		});
		await expect(
			useCase.execute(company.id, unit.id, id, { ...data, categoryIds: [(await category(other)).id] }),
		).rejects.toMatchObject({ message: "CATEGORY_NOT_FOUND" });
		await expect(
			useCase.execute(company.id, unit.id, id, { ...data, tagIds: [(await tag(other)).id] }),
		).rejects.toMatchObject({ message: "TAG_NOT_FOUND" });
		const foreign = (await withOptions(other)).options[0];
		await expect(
			useCase.execute(company.id, unit.id, id, { ...data, excludedOptionIds: [options[0], foreign] }),
		).rejects.toMatchObject({ message: "INVALID_EXCLUDED_OPTION" });
		await expect(
			useCase.execute(company.id, unit.id, id, { ...data, optionOverrides: [{ optionId: foreign }] }),
		).rejects.toMatchObject({ message: "INVALID_EXCLUDED_OPTION" });
		expect(await inUnit()).toEqual(before);
	});

	test("several exclusive options share a group, and saving updates them by id keeping their recipes", async () => {
		const { group, product } = await withOptions(company, [unit]);
		const unitProductId = product.unitProducts[0]!.id;
		const created = await useCase.execute(company.id, unit.id, unitProductId, {
			additionalOptions: [
				{ groupId: group.id, name: "Nozes", priceDeltaCents: 200 },
				{ groupId: group.id, name: "Uvas", priceDeltaCents: 300 },
			],
		});
		expect(created.additionalOptions).toHaveLength(2);
		const nozes = created.additionalOptions.find(option => option.name === "Nozes")!;
		const uvas = created.additionalOptions.find(option => option.name === "Uvas")!;
		const item = await prisma.inventoryItem.create({
			data: { companyId: company.id, name: "Nozes", unit: "gram" },
		});
		await prisma.localOptionRecipeIngredient.create({
			data: { inventoryItemId: item.id, localOptionId: nozes.id, quantityDelta: 10 },
		});

		const updated = await useCase.execute(company.id, unit.id, unitProductId, {
			additionalOptions: [
				{ groupId: group.id, id: nozes.id, name: "Nozes extra", priceDeltaCents: 250 },
				{ groupId: group.id, name: "Amêndoas", priceDeltaCents: 400 },
			],
		});
		const byName = Object.fromEntries(updated.additionalOptions.map(option => [option.name, option]));
		expect(Object.keys(byName).sort()).toEqual(["Amêndoas", "Nozes extra"]);
		expect(byName["Nozes extra"]).toMatchObject({ id: nozes.id, priceDeltaCents: 250 });
		expect(byName.Amêndoas).not.toMatchObject({ id: uvas.id });
		const recipe = await prisma.localOptionRecipeIngredient.findMany({
			where: { localOptionId: nozes.id },
		});
		expect(recipe.map(row => [row.inventoryItemId, Number(row.quantityDelta)])).toEqual([[item.id, 10]]);
		expect(await prisma.unitProductAdditionalOption.count({ where: { id: uvas.id } })).toBe(0);
	});

	test("when an option cannot be saved, the previous settings are all kept", async () => {
		const { group, options, product } = await withOptions(company, [unit]);
		const id = product.unitProducts[0]!.id;
		await useCase.execute(company.id, unit.id, id, {
			additionalOptions: [{ groupId: group.id, name: "Da casa", priceDeltaCents: 200 }],
			optionOverrides: [{ name: "Coalho", optionId: options[0] }],
		});
		const before = await inUnit();
		await expect(
			useCase.execute(company.id, unit.id, id, {
				additionalOptions: [{ groupId: group.id, name: "Caro", priceDeltaCents: tooExpensive }],
				optionOverrides: [],
				priceCentsOverride: 1,
			}),
		).rejects.toThrow();
		expect(await inUnit()).toEqual(before);
	});
});

describe("removing and listing", () => {
	test("a product leaves only the requested unit, never at another company's request", async () => {
		const second = await create.unit(company);
		const product = await create.product(company, { units: [unit, second] });
		const id = product.unitProducts[0]!.id;
		const useCase = new RemoveUnitProduct(prisma);
		await expect(useCase.execute(null, unit.id, id)).rejects.toMatchObject({ message: "UNIT_NOT_FOUND" });
		await expect(useCase.execute(other.id, unit.id, id)).rejects.toMatchObject({ message: "UNIT_NOT_FOUND" });
		await expect(useCase.execute(company.id, second.id, id)).rejects.toMatchObject({
			message: "UNIT_PRODUCT_NOT_FOUND",
		});
		expect(await inUnit()).toHaveLength(1);
		await useCase.execute(company.id, unit.id, id);
		expect([(await inUnit()).length, (await inUnit(second.id)).length]).toEqual([0, 1]);
	});

	test("a unit is listed only for its company", async () => {
		const useCase = new ListUnitProducts(prisma);
		await expect(useCase.execute(null, unit.id)).rejects.toMatchObject({ message: "UNIT_NOT_FOUND" });
		await expect(useCase.execute(other.id, unit.id)).rejects.toMatchObject({ message: "UNIT_NOT_FOUND" });
		expect(await useCase.execute(company.id, unit.id)).toEqual([]);
	});

	test("the units of a product respect the ones the person may see", async () => {
		const second = await create.unit(company);
		const product = await create.product(company, { units: [unit, second] });
		const useCase = new ListProductUnits(prisma);
		expect((await useCase.execute(company.id, product.id)).sort()).toEqual([unit.id, second.id].sort());
		expect(await useCase.execute(company.id, product.id, [second.id])).toEqual([second.id]);
		expect(await useCase.execute(company.id, product.id, [])).toEqual([]);
		await expect(useCase.execute(null, product.id)).rejects.toMatchObject({ message: "PRODUCT_NOT_FOUND" });
		await expect(useCase.execute(other.id, product.id)).rejects.toMatchObject({
			message: "PRODUCT_NOT_FOUND",
		});
	});
});

describe("choosing the units of a product", () => {
	const useCase = new SetProductUnits(prisma);
	const units = async (productId: string) =>
		(await prisma.unitProduct.findMany({ where: { productId } })).map(row => row.unitId).sort();

	test("units that stay keep their own price; the rest are added and removed", async () => {
		const [second, third] = [await create.unit(company), await create.unit(company)];
		const product = await create.product(company, { units: [unit, second] });
		await prisma.unitProduct.update({
			data: { priceCentsOverride: 1234 },
			where: { id: product.unitProducts[0]!.id },
		});
		expect(await useCase.execute(company.id, product.id, [unit.id, third.id, third.id])).toEqual([
			unit.id,
			third.id,
		]);
		expect(await units(product.id)).toEqual([unit.id, third.id].sort());
		expect(await inUnit()).toMatchObject([{ id: product.unitProducts[0]!.id, priceCentsOverride: 1234 }]);
		expect(await useCase.execute(company.id, product.id, [])).toEqual([]);
		expect(await units(product.id)).toEqual([]);
	});

	test("someone restricted to one unit does not take the product out of the others", async () => {
		const second = await create.unit(company);
		const product = await create.product(company, { units: [unit, second] });
		await useCase.execute(company.id, product.id, [], [unit.id]);
		expect(await units(product.id)).toEqual([second.id]);
	});

	test("units and products of another company are refused", async () => {
		const product = await create.product(company, { units: [unit] });
		await expect(useCase.execute(company.id, product.id, [foreignUnit.id])).rejects.toMatchObject({
			message: "UNIT_NOT_FOUND",
		});
		await expect(useCase.execute(other.id, product.id, [foreignUnit.id])).rejects.toMatchObject({
			message: "PRODUCT_NOT_FOUND",
		});
		await expect(useCase.execute(null, product.id, [])).rejects.toMatchObject({
			message: "PRODUCT_NOT_FOUND",
		});
		expect(await units(product.id)).toEqual([unit.id]);
	});
});

describe("pausing the menu of a unit", () => {
	const useCase = new UpdateUnitProductsAvailability(prisma);

	test("pauses the whole unit and only it", async () => {
		const second = await create.unit(company);
		await create.product(company, { units: [unit, second] });
		expect(await useCase.execute(company.id, unit.id, { available: false })).toEqual({ updatedCount: 1 });
		expect([...(await inUnit()), ...(await inUnit(second.id))].map(row => row.available)).toEqual([
			false,
			true,
		]);
	});

	test("by category, what the unit chose wins over the category of the product", async () => {
		const drinks = await category();
		const products = await Promise.all(
			["herda", "tirou", "colocou"].map(() => create.product(company, { units: [unit] })),
		);
		const [inherits, removed, added] = products.map(product => product.unitProducts[0]!.id) as [
			string,
			string,
			string,
		];
		await prisma.productCategory.createMany({
			data: products.slice(0, 2).map(product => ({ categoryId: drinks.id, productId: product.id })),
		});
		await prisma.unitProduct.update({ data: { categoriesOverridden: true }, where: { id: removed } });
		await prisma.unitProduct.update({
			data: { categories: { create: { categoryId: drinks.id } }, categoriesOverridden: true },
			where: { id: added },
		});
		await useCase.execute(company.id, unit.id, { available: false, categoryId: drinks.id });
		const paused = (await inUnit()).filter(row => !row.available).map(row => row.id);
		expect(paused.sort()).toEqual([inherits, added].sort());
	});

	test("units and categories of another company are refused", async () => {
		await create.product(company, { units: [unit] });
		const foreign = await category(other);
		const data = { available: false };
		await expect(useCase.execute(null, unit.id, data)).rejects.toMatchObject({ message: "UNIT_NOT_FOUND" });
		await expect(useCase.execute(other.id, unit.id, data)).rejects.toMatchObject({
			message: "UNIT_NOT_FOUND",
		});
		await expect(
			useCase.execute(company.id, unit.id, { ...data, categoryId: foreign.id }),
		).rejects.toMatchObject({ message: "CATEGORY_NOT_FOUND" });
		expect((await inUnit())[0]!.available).toBe(true);
	});
});
