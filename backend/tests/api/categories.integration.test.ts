import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as create from "../support/factories";
import { prisma } from "../support/factories";
import { ids, listed, type Panel, startPanel } from "../support/panel";

let panel: Panel;
beforeAll(async () => {
	panel = await startPanel();
}, 90_000);
afterAll(() => panel?.stop());

const category = (company: { id: string }, data: { name?: string; position?: number } = {}) =>
	prisma.category.create({ data: { companyId: company.id, name: "Bebidas", ...data } });
const stored = (id: string) => prisma.category.findUnique({ where: { id } });
const missing = { body: { error: "CATEGORY_NOT_FOUND" }, status: 404 };

describe("GET /categories", () => {
	const list = "GET /categories";

	test("follows the order of the menu and leaves out other companies", async () => {
		const { company, foreign, owner } = panel;
		const last = await category(company, { position: 9 });
		const first = await category(company, { position: 1 });
		const strange = await category(foreign, { position: 0 });
		const { body, status } = await owner.call(list);
		expect(status).toBe(200);
		expect(listed(body, last, first, strange)).toEqual(ids(first, last));
	});

	test("staff see only what their units sell, and so does the filter by unit", async () => {
		const { company, manager, otherUnit, owner, unit } = panel;
		const [here, there] = [await category(company), await category(company)];
		const sold = await create.product(company, { units: [unit] });
		const elsewhere = await create.product(company, { units: [otherUnit] });
		await prisma.productCategory.createMany({
			data: [
				{ categoryId: here.id, productId: sold.id },
				{ categoryId: there.id, productId: elsewhere.id },
			],
		});
		const own = await manager.call(list);
		expect(listed(own.body, here, there)).toEqual([here.id]);
		expect(own.body.find(({ id }: { id: string }) => id === here.id).products).toEqual([
			{ id: sold.id, title: sold.title },
		]);
		const filtered = await owner.call(list, { query: { unitId: otherUnit.id } });
		expect(listed(filtered.body, here, there)).toEqual([there.id]);
	});

	test("nobody signed in and staff of another unit are refused", async () => {
		const { manager, otherUnit, statuses } = panel;
		expect(await statuses(list, { query: { unitId: otherUnit.id } }, manager)).toEqual([401, 403]);
	});
});

describe("POST /categories", () => {
	const add = "POST /categories";

	test("a manager adds it to the end of the menu", async () => {
		const { company, manager } = panel;
		const previous = await category(company, { position: 40 });
		const body = { availableFrom: "08:00", availableUntil: "11:30", name: "Café da manhã" };
		const answer = await manager.call(add, { body });
		expect(answer).toMatchObject({ body: { ...body, position: 41 }, status: 200 });
		expect(await stored(answer.body.id)).toMatchObject({ ...body, companyId: company.id, position: 41 });
		await prisma.category.deleteMany({ where: { id: { in: [previous.id, answer.body.id] } } });
	});

	test("without a name, with an impossible time or without permission nothing is saved", async () => {
		const { attendant, manager, statuses } = panel;
		const before = await prisma.category.count();
		for (const body of [{}, { name: "" }, { availableFrom: "25:00", name: "Almoço" }])
			expect((await manager.call(add, { body })).status).toBe(422);
		expect(await statuses(add, { body: { name: "Almoço" } }, attendant)).toEqual([401, 403]);
		expect(await prisma.category.count()).toBe(before);
	});
});

describe("PUT /categories/order", () => {
	const reorder = "PUT /categories/order";

	test("saves the given order", async () => {
		const { company, manager } = panel;
		const [one, two] = [await category(company, { position: 5 }), await category(company, { position: 6 })];
		const { body, status } = await manager.call(reorder, { body: { categoryIds: [two.id, one.id] } });
		expect(status).toBe(200);
		expect(listed(body, one, two)).toEqual([two.id, one.id]);
		expect([(await stored(two.id))?.position, (await stored(one.id))?.position]).toEqual([0, 1]);
	});

	test("a category of another company, a repeated one or a refused person changes nothing", async () => {
		const { attendant, company, foreign, manager, statuses } = panel;
		const own = await category(company, { position: 7 });
		const strange = await category(foreign, { position: 8 });
		const move = (...categoryIds: string[]) => ({ body: { categoryIds } });
		expect(await manager.call(reorder, move(strange.id, own.id))).toMatchObject(missing);
		expect((await manager.call(reorder, move(own.id, own.id))).status).toBe(422);
		expect((await manager.call(reorder, move())).status).toBe(422);
		expect(await statuses(reorder, move(own.id), attendant)).toEqual([401, 403]);
		expect(await stored(own.id)).toEqual(own);
		expect(await stored(strange.id)).toEqual(strange);
	});
});

describe("PATCH /categories/{categoryId}", () => {
	const edit = "PATCH /categories/{categoryId}";

	test("changes the given fields and keeps the others", async () => {
		const { company, manager } = panel;
		const { id: categoryId, position } = await category(company, { position: 12 });
		const body = { availableUntil: "15:00", name: "Pratos" };
		expect(await manager.call(edit, { body, params: { categoryId } })).toMatchObject({ body, status: 200 });
		expect(await stored(categoryId)).toMatchObject({ ...body, availableFrom: null, position });
	});

	test("an invalid change, another company or a refused person changes nothing", async () => {
		const { attendant, company, foreign, manager, statuses } = panel;
		const [own, strange] = [await category(company), await category(foreign)];
		const params = { categoryId: own.id };
		const body = { name: "Trocada" };
		expect((await manager.call(edit, { body: { name: "" }, params })).status).toBe(422);
		expect((await manager.call(edit, { body: { position: -1 }, params })).status).toBe(422);
		expect(await manager.call(edit, { body, params: { categoryId: strange.id } })).toMatchObject(missing);
		expect(await statuses(edit, { body, params }, attendant)).toEqual([401, 403]);
		expect(await stored(own.id)).toEqual(own);
		expect(await stored(strange.id)).toEqual(strange);
	});
});

describe("DELETE /categories/{categoryId}", () => {
	const remove = "DELETE /categories/{categoryId}";

	test("removes the category and keeps its products", async () => {
		const { company, manager } = panel;
		const { id: categoryId } = await category(company);
		const product = await create.product(company);
		await prisma.productCategory.create({ data: { categoryId, productId: product.id } });
		expect((await manager.call(remove, { params: { categoryId } })).status).toBe(200);
		expect(await stored(categoryId)).toBeNull();
		expect(await prisma.product.count({ where: { id: product.id } })).toBe(1);
	});

	test("another company or a refused person removes nothing", async () => {
		const { attendant, company, foreign, manager, statuses } = panel;
		const [own, strange] = [await category(company), await category(foreign)];
		expect(await manager.call(remove, { params: { categoryId: strange.id } })).toMatchObject(missing);
		expect(await statuses(remove, { params: { categoryId: own.id } }, attendant)).toEqual([401, 403]);
		expect(await stored(own.id)).toEqual(own);
		expect(await stored(strange.id)).toEqual(strange);
	});
});
