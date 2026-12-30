import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as create from "../support/factories";
import { prisma } from "../support/factories";
import { ids, listed, type Panel, startPanel } from "../support/panel";

let panel: Panel;
beforeAll(async () => {
	panel = await startPanel();
}, 90_000);
afterAll(() => panel?.stop());

interface Company {
	id: string;
}
const category = (company: Company) =>
	prisma.category.create({ data: { companyId: company.id, name: "Lanches" } });
/** Product with one group of two options, on sale in the units. */
async function sold(company: Company, ...units: { id: string }[]) {
	const product = await create.product(company, { units });
	const group = await prisma.optionGroup.create({
		data: {
			name: "Molhos",
			options: { create: [{ name: "Verde" }, { name: "Barbecue" }] },
			productId: product.id,
		},
		include: { options: true },
	});
	return { ...product, group, options: group.options };
}
const stored = (id: string) =>
	prisma.unitProduct.findUnique({
		include: {
			additionalOptions: { include: { recipeIngredients: true } },
			categories: true,
			excludedOptions: true,
			optionOverrides: true,
			tags: true,
		},
		where: { id },
	});
const of = ({ id: unitId }: { id: string }, body?: object, params: Record<string, string> = {}) => ({
	body,
	params: { unitId, ...params },
});
const refusal = (error: string, status = 404) => ({ body: { error }, status });

describe("GET /units/{unitId}/products", () => {
	const list = "GET /units/{unitId}/products";

	test("an attendant sees what the unit sells, with its own settings", async () => {
		const { attendant, company, otherUnit, unit } = panel;
		const [here, there] = [await sold(company, unit), await sold(company, otherUnit)];
		const unitProduct = here.unitProducts[0]!;
		await prisma.unitProduct.update({ data: { priceCentsOverride: 1290 }, where: { id: unitProduct.id } });
		const { body, status } = await attendant.call(list, of(unit));
		expect(status).toBe(200);
		expect(listed(body, unitProduct, there.unitProducts[0]!)).toEqual([unitProduct.id]);
		expect(body.find(({ id }: { id: string }) => id === unitProduct.id)).toMatchObject({
			priceCentsOverride: 1290,
			productId: here.id,
		});
	});

	test("the menu of another unit or company is not shown", async () => {
		const { attendant, customer, foreignUnit, manager, otherUnit, owner, statuses } = panel;
		expect(await statuses(list, of(otherUnit), attendant, manager, customer)).toEqual([401, 403, 403, 403]);
		expect(await owner.call(list, of(foreignUnit))).toMatchObject(refusal("UNIT_NOT_FOUND"));
	});
});

describe("POST /units/{unitId}/products", () => {
	const add = "POST /units/{unitId}/products";

	test("a manager puts a product on sale with the settings of the unit", async () => {
		const { company, manager, unit } = panel;
		const product = await sold(company);
		const { id: categoryId } = await category(company);
		const [hidden, renamed] = product.options;
		const answer = await manager.call(
			add,
			of(unit, {
				additionalOptions: [{ groupId: product.group.id, name: "Da casa", priceDeltaCents: 200 }],
				categoryIds: [categoryId],
				excludedOptionIds: [hidden!.id],
				optionOverrides: [{ name: "Defumado", optionId: renamed!.id }],
				priceCentsOverride: 1500,
				productId: product.id,
				stock: 8,
			}),
		);
		expect(answer).toMatchObject({
			body: { categoryIds: [categoryId], excludedOptionIds: [hidden!.id], priceCentsOverride: 1500 },
			status: 200,
		});
		expect(await stored(answer.body.id)).toMatchObject({
			additionalOptions: [{ name: "Da casa", priceDeltaCents: 200 }],
			categories: [{ categoryId }],
			categoriesOverridden: true,
			excludedOptions: [{ optionId: hidden!.id }],
			optionOverrides: [{ name: "Defumado", optionId: renamed!.id }],
			productId: product.id,
			stock: 8,
			unitId: unit.id,
		});
		expect(await manager.call(add, of(unit, { productId: product.id }))).toMatchObject(
			refusal("UNIT_PRODUCT_EXISTS", 409),
		);
	});

	test("nothing invalid or of somebody else goes on sale", async () => {
		const { attendant, company, foreign, foreignUnit, manager, otherUnit, owner, statuses, unit } = panel;
		const [product, strange, other] = [await sold(company), await sold(foreign), await sold(company)];
		const { id: strangeCategory } = await category(foreign);
		const before = await prisma.unitProduct.count();
		const body = { productId: product.id };
		for (const change of [{ priceCentsOverride: -1 }, { stock: 1.5 }, { productId: "" }])
			expect((await manager.call(add, of(unit, { ...body, ...change }))).status).toBe(422);
		expect(await manager.call(add, of(unit, { productId: strange.id }))).toMatchObject(
			refusal("PRODUCT_NOT_FOUND"),
		);
		expect(await manager.call(add, of(unit, { ...body, categoryIds: [strangeCategory] }))).toMatchObject(
			refusal("CATEGORY_NOT_FOUND"),
		);
		for (const { options } of [strange, other])
			expect(
				await manager.call(add, of(unit, { ...body, excludedOptionIds: [options[0]!.id] })),
			).toMatchObject(refusal("INVALID_EXCLUDED_OPTION", 422));
		expect(await owner.call(add, of(foreignUnit, body))).toMatchObject(refusal("UNIT_NOT_FOUND"));
		expect(await statuses(add, of(otherUnit, body), manager)).toEqual([401, 403]);
		expect((await attendant.call(add, of(unit, body))).status).toBe(403);
		expect(await prisma.unitProduct.count()).toBe(before);
	});
});

describe("PATCH /units/{unitId}/products/{unitProductId}", () => {
	const edit = "PATCH /units/{unitId}/products/{unitProductId}";

	test("changes only the settings of the unit, and null inherits the product again", async () => {
		const { company, manager, otherUnit, unit } = panel;
		const product = await sold(company, unit, otherUnit);
		const [own, elsewhere] = product.unitProducts;
		const unitProductId = own!.id;
		const { id: categoryId } = await category(company);
		const change = {
			available: false,
			categoryIds: [categoryId],
			optionOverrides: [{ optionId: product.options[0]!.id, priceDeltaCents: 50 }],
			promotionalPriceCents: 800,
			window: { availableFrom: "18:00", availableUntil: "22:00" },
		};
		expect(await manager.call(edit, of(unit, change, { unitProductId }))).toMatchObject({
			body: {
				available: false,
				categoryIds: [categoryId],
				promotionalPriceCents: 800,
				windowOverridden: true,
			},
			status: 200,
		});
		expect(await stored(unitProductId)).toMatchObject({
			availableFrom: "18:00",
			categories: [{ categoryId }],
			optionOverrides: [{ optionId: product.options[0]!.id, priceDeltaCents: 50 }],
			promotionalPriceCents: 800,
		});
		await manager.call(edit, of(unit, { categoryIds: null, window: null }, { unitProductId }));
		expect(await stored(unitProductId)).toMatchObject({
			availableFrom: null,
			categories: [],
			categoriesOverridden: false,
			promotionalPriceCents: 800,
			windowOverridden: false,
		});
		expect(await stored(elsewhere!.id)).toMatchObject({ available: true, promotionalPriceCents: null });
		expect(await prisma.product.findUnique({ where: { id: product.id } })).toMatchObject({
			availableFrom: null,
			basePriceCents: 1000,
		});
	});

	test("keeps exclusive options by id with their recipes, several in the same group", async () => {
		const { company, manager, unit } = panel;
		const product = await sold(company, unit);
		const unitProductId = product.unitProducts[0]!.id;
		const item = await prisma.inventoryItem.create({
			data: { companyId: company.id, name: "Nozes", unit: "gram" },
		});
		const first = await manager.call(
			edit,
			of(
				unit,
				{
					additionalOptions: [
						{ groupId: product.group.id, name: "Nozes", priceDeltaCents: 200 },
						{ groupId: product.group.id, name: "Uvas", priceDeltaCents: 300 },
					],
				},
				{ unitProductId },
			),
		);
		expect(first.status).toBe(200);
		expect(first.body.additionalOptions).toHaveLength(2);
		const nozes = first.body.additionalOptions.find(({ name }: { name: string }) => name === "Nozes");
		const uvas = first.body.additionalOptions.find(({ name }: { name: string }) => name === "Uvas");
		await prisma.localOptionRecipeIngredient.create({
			data: { inventoryItemId: item.id, localOptionId: nozes.id, quantityDelta: 5 },
		});
		const second = await manager.call(
			edit,
			of(
				unit,
				{
					additionalOptions: [
						{ groupId: product.group.id, id: nozes.id, name: "Nozes extra", priceDeltaCents: 250 },
						{ groupId: product.group.id, name: "Amêndoas", priceDeltaCents: 400 },
					],
				},
				{ unitProductId },
			),
		);
		expect(second.status).toBe(200);
		const stored = await prisma.unitProductAdditionalOption.findMany({
			include: { recipeIngredients: true },
			where: { unitProductId },
		});
		expect(stored).toHaveLength(2);
		expect(stored.some(option => option.id === uvas.id)).toBe(false);
		const kept = stored.find(option => option.id === nozes.id)!;
		expect(kept).toMatchObject({ name: "Nozes extra", priceDeltaCents: 250 });
		expect(kept.recipeIngredients.map(row => [row.inventoryItemId, Number(row.quantityDelta)])).toEqual([
			[item.id, 5],
		]);
	});

	test("invalid settings, another unit, another company or a refused person changes nothing", async () => {
		const { attendant, company, foreign, foreignUnit, manager, otherUnit, owner, statuses, unit } = panel;
		const own = (await sold(company, unit)).unitProducts[0]!;
		const there = (await sold(company, otherUnit)).unitProducts[0]!;
		const strange = (await sold(foreign, foreignUnit)).unitProducts[0]!;
		const all = [own, there, strange];
		const before = await Promise.all(all.map(({ id }) => stored(id)));
		const body = { available: false };
		const on = (where: { id: string }, { id: unitProductId }: { id: string }, change: object = body) =>
			of(where, change, { unitProductId });
		for (const change of [{ stock: -1 }, { window: { availableFrom: "noon" } }])
			expect((await manager.call(edit, on(unit, own, change))).status).toBe(422);
		const { id: strangeCategory } = await category(foreign);
		expect(
			await manager.call(edit, on(unit, own, { ...body, categoryIds: [strangeCategory] })),
		).toMatchObject(refusal("CATEGORY_NOT_FOUND"));
		// Naming the own unit does not open the products of the others.
		for (const target of [there, strange])
			expect(await manager.call(edit, on(unit, target))).toMatchObject(refusal("UNIT_PRODUCT_NOT_FOUND"));
		expect(await owner.call(edit, on(foreignUnit, strange))).toMatchObject(refusal("UNIT_NOT_FOUND"));
		expect(await statuses(edit, on(otherUnit, there), manager)).toEqual([401, 403]);
		expect((await attendant.call(edit, on(unit, own))).status).toBe(403);
		expect(await Promise.all(all.map(({ id }) => stored(id)))).toEqual(before);
	});
});

describe("DELETE /units/{unitId}/products/{unitProductId}", () => {
	const remove = "DELETE /units/{unitId}/products/{unitProductId}";

	test("takes the product out of the unit only", async () => {
		const { company, manager, otherUnit, unit } = panel;
		const product = await sold(company, unit, otherUnit);
		const [own, elsewhere] = product.unitProducts;
		expect((await manager.call(remove, of(unit, undefined, { unitProductId: own!.id }))).status).toBe(200);
		expect(await stored(own!.id)).toBeNull();
		expect(await stored(elsewhere!.id)).not.toBeNull();
		expect(await prisma.product.count({ where: { id: product.id } })).toBe(1);
	});

	test("another unit, another company or a refused person removes nothing", async () => {
		const { attendant, company, foreign, foreignUnit, manager, otherUnit, owner, statuses, unit } = panel;
		const own = (await sold(company, unit)).unitProducts[0]!;
		const there = (await sold(company, otherUnit)).unitProducts[0]!;
		const strange = (await sold(foreign, foreignUnit)).unitProducts[0]!;
		const on = (where: { id: string }, { id: unitProductId }: { id: string }) =>
			of(where, undefined, { unitProductId });
		expect(await manager.call(remove, on(unit, there))).toMatchObject(refusal("UNIT_PRODUCT_NOT_FOUND"));
		expect(await owner.call(remove, on(foreignUnit, strange))).toMatchObject(refusal("UNIT_NOT_FOUND"));
		expect(await statuses(remove, on(otherUnit, there), manager)).toEqual([401, 403]);
		expect((await attendant.call(remove, on(unit, own))).status).toBe(403);
		for (const { id } of [own, there, strange]) expect(await stored(id)).not.toBeNull();
	});
});

describe("PATCH /units/{unitId}/products/availability", () => {
	const pause = "PATCH /units/{unitId}/products/availability";

	test("a manager pauses the unit, or only a category as the unit sees it", async () => {
		const { api, company, otherUnit } = panel;
		const unit = await create.unit(company);
		const manager = await api.as("manager", { units: [unit] });
		const [plain, listedHere] = [await sold(company, unit, otherUnit), await sold(company, unit)];
		const { id: categoryId } = await category(company);
		const [here, elsewhere] = plain.unitProducts;
		const own = listedHere.unitProducts[0]!;
		await prisma.unitProduct.update({
			data: { categories: { create: { categoryId } }, categoriesOverridden: true },
			where: { id: own.id },
		});
		const available = async () =>
			(await Promise.all(ids(here!, own, elsewhere!).map(stored))).map(row => row?.available);
		expect(await manager.call(pause, of(unit, { available: false, categoryId }))).toMatchObject({
			body: { updatedCount: 1 },
			status: 200,
		});
		expect(await available()).toEqual([true, false, true]);
		expect((await manager.call(pause, of(unit, { available: false }))).body).toEqual({ updatedCount: 2 });
		expect(await available()).toEqual([false, false, true]);
	});

	test("another unit, another company or a refused person pauses nothing", async () => {
		const { company, courier, foreign, foreignUnit, manager, otherUnit, owner, statuses, unit } = panel;
		const rows = [
			(await sold(company, unit)).unitProducts[0]!,
			(await sold(company, otherUnit)).unitProducts[0]!,
			(await sold(foreign, foreignUnit)).unitProducts[0]!,
		];
		const body = { available: false };
		expect((await manager.call(pause, of(unit, {}))).status).toBe(422);
		const { id: categoryId } = await category(foreign);
		expect(await manager.call(pause, of(unit, { ...body, categoryId }))).toMatchObject(
			refusal("CATEGORY_NOT_FOUND"),
		);
		expect(await owner.call(pause, of(foreignUnit, body))).toMatchObject(refusal("UNIT_NOT_FOUND"));
		expect(await statuses(pause, of(otherUnit, body), manager)).toEqual([401, 403]);
		expect((await courier.call(pause, of(unit, body))).status).toBe(403);
		for (const { id } of rows) expect(await stored(id)).toMatchObject({ available: true });
	});
});

describe("recipe of an option that only one unit has", () => {
	const path = "/units/{unitId}/products/{unitProductId}/local-options/{localOptionId}/recipe";
	const [read, save] = [`GET ${path}`, `PUT ${path}`];

	const ingredient = (company: Company) =>
		prisma.inventoryItem.create({
			data: { companyId: company.id, name: `Insumo ${crypto.randomUUID()}`, unit: "gram" },
		});
	/** Exclusive option of the unit, using 5 g of an ingredient. */
	async function option(company: Company, unit: { id: string }) {
		const { group, unitProducts } = await sold(company, unit);
		const { id: inventoryItemId } = await ingredient(company);
		const { id: localOptionId } = await prisma.unitProductAdditionalOption.create({
			data: {
				groupId: group.id,
				name: "Da casa",
				recipeIngredients: { create: { inventoryItemId, quantityDelta: 5 } },
				unitProductId: unitProducts[0]!.id,
			},
		});
		return {
			inventoryItemId,
			params: { localOptionId, unitId: unit.id, unitProductId: unitProducts[0]!.id },
			recipe: async () =>
				(await stored(unitProducts[0]!.id))?.additionalOptions[0]?.recipeIngredients.map(row => [
					row.inventoryItemId,
					Number(row.quantityDelta),
				]),
		};
	}

	test("a manager replaces it and an attendant reads it", async () => {
		const { attendant, company, manager, unit } = panel;
		const { params, recipe } = await option(company, unit);
		const { id: inventoryItemId } = await ingredient(company);
		const body = { ingredients: [{ inventoryItemId, quantityDelta: -12.5 }] };
		expect(await manager.call(save, { body, params })).toMatchObject({ body, status: 200 });
		expect(await recipe()).toEqual([[inventoryItemId, -12.5]]);
		expect(await attendant.call(read, { params })).toMatchObject({ body, status: 200 });
	});

	test("an ingredient of another company, another unit or a refused person changes nothing", async () => {
		const { attendant, company, customer, foreign, foreignUnit, manager, otherUnit, owner, statuses, unit } =
			panel;
		const [own, there, strange] = [
			await option(company, unit),
			await option(company, otherUnit),
			await option(foreign, foreignUnit),
		];
		const body = { ingredients: [] };
		const foreignItem = { ingredients: [{ inventoryItemId: strange.inventoryItemId, quantityDelta: 1 }] };
		expect(await manager.call(save, { body: foreignItem, params: own.params })).toMatchObject(
			refusal("INVENTORY_SCOPE_INVALID"),
		);
		expect((await manager.call(save, { body: {}, params: own.params })).status).toBe(422);
		expect(await statuses(save, { body, params: there.params }, manager)).toEqual([401, 403]);
		expect(await statuses(read, { params: there.params }, manager, customer)).toEqual([401, 403, 403]);
		expect((await attendant.call(save, { body, params: own.params })).status).toBe(403);
		for (const name of [read, save])
			expect(
				await owner.call(name, { body: name === save ? body : undefined, params: strange.params }),
			).toMatchObject(refusal("LOCAL_OPTION_NOT_FOUND"));
		for (const { inventoryItemId, recipe } of [own, there, strange])
			expect(await recipe()).toEqual([[inventoryItemId, 5]]);
	});

	test("naming the own unit does not open the recipe of another one", async () => {
		const { company, manager, otherUnit, unit } = panel;
		const { inventoryItemId, params, recipe } = await option(company, otherUnit);
		const disguised = { ...params, unitId: unit.id };
		expect(await manager.call(read, { params: disguised })).toMatchObject(refusal("LOCAL_OPTION_NOT_FOUND"));
		expect(await manager.call(save, { body: { ingredients: [] }, params: disguised })).toMatchObject(
			refusal("LOCAL_OPTION_NOT_FOUND"),
		);
		expect(await recipe()).toEqual([[inventoryItemId, 5]]);
	});
});
