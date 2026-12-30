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
const tag = (company: Company) => prisma.tag.create({ data: { companyId: company.id, name: "Novidade" } });
const stored = (id: string) =>
	prisma.product.findUnique({
		include: {
			categories: true,
			recipeIngredients: true,
			tags: true,
			unitProducts: { orderBy: { unitId: "asc" } },
		},
		where: { id },
	});
const unitsOf = async (id: string) => (await stored(id))?.unitProducts.map(({ unitId }) => unitId);
const sorted = (...units: { id: string }[]) => ids(...units).sort();
const of = ({ id: productId }: { id: string }, body?: object) => ({ body, params: { productId } });
const missing = { body: { error: "PRODUCT_NOT_FOUND" }, status: 404 };
const title = (name: string) => `${name} ${crypto.randomUUID().slice(0, 8)}`;

describe("GET /products", () => {
	const list = "GET /products";

	test("the owner sees the catalog by title, with where each product is on sale", async () => {
		const { company, foreign, otherUnit, owner, unit } = panel;
		const last = await create.product(company, { title: title("Zimbro") });
		const first = await create.product(company, { title: title("Abacaxi"), units: [unit, otherUnit] });
		const strange = await create.product(foreign);
		await prisma.unitProduct.update({ data: { available: false }, where: { id: first.unitProducts[1]!.id } });
		const { body, status } = await owner.call(list);
		expect(status).toBe(200);
		expect(listed(body, last, first, strange)).toEqual(ids(first, last));
		const { unitAvailability } = body.find(({ id }: { id: string }) => id === first.id);
		expect(unitAvailability).toHaveLength(2);
		expect(unitAvailability).toContainEqual({
			available: false,
			unitId: otherUnit.id,
			unitProductId: first.unitProducts[1]!.id,
		});
	});

	test("staff see only what their units sell, and only their units in it", async () => {
		const { attendant, company, manager, otherUnit, unit } = panel;
		const [both, there] = [
			await create.product(company, { units: [unit, otherUnit] }),
			await create.product(company, { units: [otherUnit] }),
		];
		for (const caller of [attendant, manager]) {
			const { body } = await caller.call(list);
			expect(listed(body, both, there)).toEqual([both.id]);
			expect(body.find(({ id }: { id: string }) => id === both.id).unitAvailability).toEqual([
				{ available: true, unitId: unit.id, unitProductId: both.unitProducts[0]!.id },
			]);
		}
	});

	test("nobody signed in and customers are refused", async () => {
		expect(await panel.statuses(list, {}, panel.customer)).toEqual([401, 403]);
	});
});

describe("POST /products", () => {
	const add = "POST /products";

	test("the owner puts it on sale in every unit, and a manager in the assigned ones", async () => {
		const { company, manager, otherUnit, owner, unit } = panel;
		const [{ id: categoryId }, { id: tagId }] = [await category(company), await tag(company)];
		const body = { basePriceCents: 1890, description: "Com queijo", title: title("Tapioca") };
		const answer = await owner.call(add, { body: { ...body, categoryIds: [categoryId], tagIds: [tagId] } });
		expect(answer).toMatchObject({
			body: { ...body, categories: [{ id: categoryId }], tags: [{ id: tagId }] },
			status: 200,
		});
		expect(await stored(answer.body.id)).toMatchObject({
			...body,
			categories: [{ categoryId }],
			companyId: company.id,
			tags: [{ tagId }],
		});
		expect(await unitsOf(answer.body.id)).toEqual(sorted(unit, otherUnit));
		const own = await manager.call(add, { body: { title: title("Cuscuz") } });
		expect(await unitsOf(own.body.id)).toEqual([unit.id]);
	});

	test("a repeated title, invalid data or something out of reach saves nothing", async () => {
		const { attendant, company, foreign, foreignUnit, manager, otherUnit, owner, statuses } = panel;
		const taken = await owner.call(add, { body: { title: title("Bolo") } });
		const before = await prisma.product.count();
		expect(await owner.call(add, { body: { title: taken.body.title } })).toMatchObject({
			body: { error: "PRODUCT_ALREADY_EXISTS" },
			status: 409,
		});
		const body = { title: title("Suco") };
		for (const change of [{ title: "" }, { basePriceCents: -1 }, { availableFrom: "24:00" }])
			expect((await manager.call(add, { body: { ...body, ...change } })).status).toBe(422);
		expect(
			await owner.call(add, { body: { ...body, categoryIds: [(await category(foreign)).id] } }),
		).toMatchObject({ body: { error: "CATEGORY_NOT_FOUND" }, status: 404 });
		expect(await owner.call(add, { body: { ...body, tagIds: [(await tag(foreign)).id] } })).toMatchObject({
			body: { error: "TAG_NOT_FOUND" },
			status: 404,
		});
		expect((await owner.call(add, { body: { ...body, unitIds: [foreignUnit.id] } })).status).toBe(404);
		expect((await manager.call(add, { body: { ...body, unitIds: [otherUnit.id] } })).status).toBe(403);
		expect(await statuses(add, { body }, attendant)).toEqual([401, 403]);
		expect(await prisma.product.count()).toBe(before);
		expect(await prisma.product.count({ where: { companyId: company.id, title: body.title } })).toBe(0);
	});
});

describe("PATCH /products/{productId}", () => {
	const edit = "PATCH /products/{productId}";

	test("a manager changes the given fields and the categories, and the others stay", async () => {
		const { company, manager, unit } = panel;
		const product = await create.product(company, { description: "Antiga", units: [unit] });
		const { id: categoryId } = await category(company);
		const body = { availableFrom: "11:00", basePriceCents: 2500, imageUrl: "https://cdn.test/a.png" };
		expect(await manager.call(edit, of(product, { ...body, categoryIds: [categoryId] }))).toMatchObject({
			body: { ...body, categories: [{ id: categoryId }], title: product.title },
			status: 200,
		});
		expect(await stored(product.id)).toMatchObject({
			...body,
			categories: [{ categoryId }],
			description: "Antiga",
			title: product.title,
			unitProducts: [{ unitId: unit.id }],
		});
	});

	test("invalid data, a taken title, another company or a refused person changes nothing", async () => {
		const { attendant, company, foreign, manager, statuses, unit } = panel;
		const own = await create.product(company, { units: [unit] });
		const strange = await create.product(foreign);
		const taken = await manager.call("POST /products", { body: { title: title("Pudim") } });
		const before = [await stored(own.id), await stored(strange.id)];
		expect(await manager.call(edit, of(own, { unitIds: [unit.id] }))).toMatchObject({
			body: { error: "PRODUCT_UNIT_IDS_NOT_ALLOWED" },
			status: 422,
		});
		expect((await manager.call(edit, of(own, { title: "" }))).status).toBe(422);
		expect((await manager.call(edit, of(own, { basePriceCents: 10.5 }))).status).toBe(422);
		expect(await manager.call(edit, of(own, { title: taken.body.title }))).toMatchObject({
			body: { error: "PRODUCT_ALREADY_EXISTS" },
			status: 409,
		});
		const { id: strangeCategory } = await category(foreign);
		expect((await manager.call(edit, of(own, { categoryIds: [strangeCategory] }))).status).toBe(404);
		expect(await manager.call(edit, of(strange, { basePriceCents: 1 }))).toMatchObject(missing);
		expect(await statuses(edit, of(own, { basePriceCents: 1 }), attendant)).toEqual([401, 403]);
		expect([await stored(own.id), await stored(strange.id)]).toEqual(before);
	});
});

describe("DELETE /products/{productId}", () => {
	const remove = "DELETE /products/{productId}";

	test("takes it out of the menu and keeps it in the orders", async () => {
		const { company, customer, manager, unit } = panel;
		const product = await create.product(company, { units: [unit] });
		const order = await create.order({ customer: customer.customer, unit }, { items: [{ product }] });
		expect((await manager.call(remove, of(product))).status).toBe(200);
		expect(await stored(product.id)).toBeNull();
		expect(await prisma.unitProduct.count({ where: { productId: product.id } })).toBe(0);
		expect(await prisma.orderItem.findMany({ where: { orderId: order.id } })).toMatchObject([
			{ productName: product.title, total: 1000 },
		]);
	});

	test("another company or a refused person removes nothing", async () => {
		const { attendant, company, foreign, manager, statuses, unit } = panel;
		const [own, strange] = [await create.product(company, { units: [unit] }), await create.product(foreign)];
		expect(await manager.call(remove, of(strange))).toMatchObject(missing);
		expect(await statuses(remove, of(own), attendant)).toEqual([401, 403]);
		for (const { id } of [own, strange]) expect(await stored(id)).not.toBeNull();
	});
});

describe("PATCH /products/{productId}/availability", () => {
	const pause = "PATCH /products/{productId}/availability";
	const availability = async (id: string) =>
		Object.fromEntries((await stored(id))!.unitProducts.map(row => [row.unitId, row.available]));

	test("an attendant pauses it in the assigned units, and the owner in the chosen one", async () => {
		const { attendant, company, otherUnit, owner, unit } = panel;
		const product = await create.product(company, { units: [unit, otherUnit] });
		expect(await attendant.call(pause, of(product, { available: false }))).toMatchObject({
			body: { updatedCount: 1 },
			status: 200,
		});
		expect(await availability(product.id)).toEqual({ [otherUnit.id]: true, [unit.id]: false });
		await owner.call(pause, of(product, { available: true, unitId: unit.id }));
		await owner.call(pause, of(product, { available: false, unitId: otherUnit.id }));
		expect(await availability(product.id)).toEqual({ [otherUnit.id]: false, [unit.id]: true });
	});

	test("another unit, another company or a refused person pauses nothing", async () => {
		const { attendant, company, courier, foreign, foreignUnit, otherUnit, owner, statuses, unit } = panel;
		const own = await create.product(company, { units: [unit, otherUnit] });
		const strange = await create.product(foreign, { units: [foreignUnit] });
		const body = { available: false };
		expect((await attendant.call(pause, of(own, { ...body, unitId: otherUnit.id }))).status).toBe(403);
		expect((await attendant.call(pause, of(own, { available: "no" }))).status).toBe(422);
		expect(await statuses(pause, of(own, body), courier)).toEqual([401, 403]);
		expect((await owner.call(pause, of(strange, body))).body).toEqual({ updatedCount: 0 });
		expect(await availability(own.id)).toEqual({ [otherUnit.id]: true, [unit.id]: true });
		expect(await availability(strange.id)).toEqual({ [foreignUnit.id]: true });
	});
});

describe("PATCH /products/availability", () => {
	const pause = "PATCH /products/availability";
	const available = async (...rows: { id: string }[]) =>
		(await prisma.unitProduct.findMany({ where: { available: true, id: { in: ids(...rows) } } })).length;

	test("an attendant pauses a category or a tag in the assigned units", async () => {
		const { attendant, company, otherUnit, unit } = panel;
		const [{ id: categoryId }, { id: tagId }] = [await category(company), await tag(company)];
		const grouped = await create.product(company, { units: [unit, otherUnit] });
		const tagged = await create.product(company, { units: [unit] });
		await prisma.productCategory.create({ data: { categoryId, productId: grouped.id } });
		await prisma.productTag.create({ data: { productId: tagged.id, tagId } });
		const [here, there] = grouped.unitProducts;
		expect(await attendant.call(pause, { body: { available: false, categoryId } })).toMatchObject({
			body: { updatedCount: 1 },
			status: 200,
		});
		expect(await available(here!)).toBe(0);
		expect(await available(there!, ...tagged.unitProducts)).toBe(2);
		await attendant.call(pause, { body: { available: false, tagId } });
		expect(await available(...tagged.unitProducts)).toBe(0);
		await attendant.call(pause, { body: { available: true, categoryId, unitId: unit.id } });
		expect(await available(here!)).toBe(1);
	});

	test("the unit's own category and tag override decide the bulk pause", async () => {
		const { attendant, company, otherUnit, unit } = panel;
		const [{ id: categoryId }, { id: tagId }] = [await category(company), await tag(company)];
		const [removed, added] = await Promise.all([
			create.product(company, { units: [unit, otherUnit] }),
			create.product(company, { units: [unit, otherUnit] }),
		]);
		await prisma.productCategory.create({ data: { categoryId, productId: removed.id } });
		await prisma.productTag.create({ data: { productId: removed.id, tagId } });
		await prisma.unitProduct.update({
			data: { categoriesOverridden: true, tagsOverridden: true },
			where: { id: removed.unitProducts[0]!.id },
		});
		await prisma.unitProduct.update({
			data: { categories: { create: { categoryId } }, categoriesOverridden: true },
			where: { id: added.unitProducts[0]!.id },
		});
		await prisma.unitProduct.update({
			data: { tags: { create: { tagId } }, tagsOverridden: true },
			where: { id: added.unitProducts[0]!.id },
		});
		const availability = async (...rows: { id: string }[]) =>
			Object.fromEntries(
				(await prisma.unitProduct.findMany({ where: { id: { in: ids(...rows) } } })).map(row => [
					row.id,
					row.available,
				]),
			);
		await attendant.call(pause, { body: { available: false, categoryId } });
		expect(await availability(removed.unitProducts[0]!, added.unitProducts[0]!)).toEqual({
			[removed.unitProducts[0]!.id]: true,
			[added.unitProducts[0]!.id]: false,
		});
		await attendant.call(pause, { body: { available: true } });
		await attendant.call(pause, { body: { available: false, tagId } });
		expect(await availability(removed.unitProducts[0]!, added.unitProducts[0]!)).toEqual({
			[removed.unitProducts[0]!.id]: true,
			[added.unitProducts[0]!.id]: false,
		});
	});

	test("another unit, another company or a refused person pauses nothing", async () => {
		const { attendant, company, courier, foreign, foreignUnit, otherUnit, owner, statuses, unit } = panel;
		const [own, strangers] = [await category(company), await category(foreign)];
		const product = await create.product(company, { units: [unit, otherUnit] });
		const strange = await create.product(foreign, { units: [foreignUnit] });
		await prisma.productCategory.createMany({
			data: [
				{ categoryId: own.id, productId: product.id },
				{ categoryId: strangers.id, productId: strange.id },
			],
		});
		const body = { available: false, categoryId: own.id };
		expect((await attendant.call(pause, { body: { ...body, unitId: otherUnit.id } })).status).toBe(403);
		expect((await attendant.call(pause, { body: { categoryId: own.id } })).status).toBe(422);
		expect(await statuses(pause, { body }, courier)).toEqual([401, 403]);
		expect((await owner.call(pause, { body: { ...body, categoryId: strangers.id } })).body).toEqual({
			updatedCount: 0,
		});
		expect(await available(...product.unitProducts, ...strange.unitProducts)).toBe(3);
	});
});

describe("units of a product", () => {
	const read = "GET /products/{productId}/units";
	const save = "PUT /products/{productId}/units";

	test("the owner replaces them, and the ones kept hold their settings", async () => {
		const { company, otherUnit, owner, unit } = panel;
		const product = await create.product(company, { units: [unit] });
		const { id } = product.unitProducts[0]!;
		await prisma.unitProduct.update({ data: { priceCentsOverride: 777 }, where: { id } });
		const both = { unitIds: ids(otherUnit, unit) };
		expect((await owner.call(save, of(product, both))).status).toBe(200);
		expect(await unitsOf(product.id)).toEqual(sorted(unit, otherUnit));
		expect(await prisma.unitProduct.findUnique({ where: { id } })).toMatchObject({ priceCentsOverride: 777 });
		const { body, status } = await owner.call(read, of(product));
		expect({ body: body.sort(), status }).toEqual({ body: sorted(unit, otherUnit), status: 200 });
		await owner.call(save, of(product, { unitIds: [] }));
		expect(await unitsOf(product.id)).toEqual([]);
	});

	test("a manager neither sees nor changes the units not assigned", async () => {
		const { company, manager, otherUnit, unit } = panel;
		const product = await create.product(company, { units: [unit, otherUnit] });
		expect((await manager.call(read, of(product))).body).toEqual([unit.id]);
		expect((await manager.call(save, of(product, { unitIds: ids(unit, otherUnit) }))).status).toBe(403);
		expect((await manager.call(save, of(product, { unitIds: [] }))).status).toBe(200);
		expect(await unitsOf(product.id)).toEqual([otherUnit.id]);
	});

	test("another company's product or unit, or a refused person changes nothing", async () => {
		const { attendant, company, customer, foreign, foreignUnit, owner, statuses, unit } = panel;
		const own = await create.product(company, { units: [unit] });
		const strange = await create.product(foreign, { units: [foreignUnit] });
		expect(await owner.call(read, of(strange))).toMatchObject(missing);
		expect(await owner.call(save, of(strange, { unitIds: [] }))).toMatchObject(missing);
		expect(await owner.call(save, of(own, { unitIds: [foreignUnit.id] }))).toMatchObject({
			body: { error: "UNIT_NOT_FOUND" },
			status: 404,
		});
		expect((await owner.call(save, of(own, {}))).status).toBe(422);
		expect(await statuses(save, of(own, { unitIds: [] }), attendant)).toEqual([401, 403]);
		expect(await statuses(read, of(own), customer)).toEqual([401, 403]);
		expect(await unitsOf(own.id)).toEqual([unit.id]);
		expect(await unitsOf(strange.id)).toEqual([foreignUnit.id]);
	});
});

describe("recipe of a product", () => {
	const read = "GET /products/{productId}/recipe";
	const save = "PUT /products/{productId}/recipe";
	const ingredient = (company: Company) =>
		prisma.inventoryItem.create({ data: { companyId: company.id, name: title("Insumo"), unit: "gram" } });
	const option = async ({ id: productId }: { id: string }) => {
		const group = await prisma.optionGroup.create({
			data: { name: "Tamanho", options: { create: { name: "Grande" } }, productId },
			include: { options: true },
		});
		return group.options[0]!;
	};
	const recipeOf = async (productId: string) =>
		(await prisma.productRecipeIngredient.findMany({ where: { productId } })).map(row => [
			row.inventoryItemId,
			Number(row.quantity),
		]);

	test("a manager replaces it, with what each option changes, and an attendant reads it", async () => {
		const { attendant, company, manager, unit } = panel;
		const product = await create.product(company, { units: [unit] });
		const [flour, cheese] = [await ingredient(company), await ingredient(company)];
		const { id: optionId } = await option(product);
		await prisma.productRecipeIngredient.create({
			data: { inventoryItemId: cheese.id, productId: product.id, quantity: 1 },
		});
		const body = {
			ingredients: [{ inventoryItemId: flour.id, quantity: 80.5 }],
			optionDeltas: [{ ingredients: [{ inventoryItemId: flour.id, quantityDelta: 40 }], optionId }],
		};
		expect(await manager.call(save, of(product, body))).toMatchObject({ body, status: 200 });
		expect(await recipeOf(product.id)).toEqual([[flour.id, 80.5]]);
		expect(await attendant.call(read, of(product))).toMatchObject({ body, status: 200 });
	});

	test("what is not of the product or company, or a refused person changes nothing", async () => {
		const { attendant, company, customer, foreign, manager, owner, statuses, unit } = panel;
		const [own, other] = [await create.product(company, { units: [unit] }), await create.product(company)];
		const strange = await create.product(foreign);
		const [flour, abroad] = [await ingredient(company), await ingredient(foreign)];
		await prisma.productRecipeIngredient.createMany({
			data: [
				{ inventoryItemId: flour.id, productId: own.id, quantity: 3 },
				{ inventoryItemId: abroad.id, productId: strange.id, quantity: 3 },
			],
		});
		const empty = { ingredients: [], optionDeltas: [] };
		const using = ({ id }: { id: string }, quantity = 1) => ({
			...empty,
			ingredients: [{ inventoryItemId: id, quantity }],
		});
		expect((await manager.call(save, of(own, using(flour, -1)))).status).toBe(422);
		expect(await manager.call(save, of(own, using(abroad)))).toMatchObject({
			body: { error: "INVENTORY_SCOPE_INVALID" },
			status: 404,
		});
		const { id: optionId } = await option(other);
		expect(
			await manager.call(save, of(own, { ...empty, optionDeltas: [{ ingredients: [], optionId }] })),
		).toMatchObject({ body: { error: "INVALID_RECIPE_OPTION" }, status: 422 });
		expect(await owner.call(read, of(strange))).toMatchObject(missing);
		expect(await owner.call(save, of(strange, empty))).toMatchObject(missing);
		expect(await statuses(save, of(own, empty), attendant)).toEqual([401, 403]);
		expect(await statuses(read, of(own), customer)).toEqual([401, 403]);
		expect(await recipeOf(own.id)).toEqual([[flour.id, 3]]);
		expect(await recipeOf(strange.id)).toEqual([[abroad.id, 3]]);
	});
});
