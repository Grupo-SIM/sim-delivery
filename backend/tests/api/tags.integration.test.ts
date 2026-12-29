import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as create from "../support/factories";
import { prisma } from "../support/factories";
import { ids, listed, type Panel, startPanel } from "../support/panel";

let panel: Panel;
beforeAll(async () => {
	panel = await startPanel();
}, 90_000);
afterAll(() => panel?.stop());

const tag = (company: { id: string }, name = "Novidade") =>
	prisma.tag.create({ data: { color: "#22c55e", companyId: company.id, name } });
const stored = (id: string) => prisma.tag.findUnique({ where: { id } });
const missing = { body: { error: "TAG_NOT_FOUND" }, status: 404 };

describe("GET /tags", () => {
	const list = "GET /tags";

	test("goes by name and leaves out other companies", async () => {
		const { company, foreign, owner } = panel;
		const [last, first, strange] = [
			await tag(company, "Vegano"),
			await tag(company, "Apimentado"),
			await tag(foreign, "Leve"),
		];
		const { body, status } = await owner.call(list);
		expect(status).toBe(200);
		expect(listed(body, last, first, strange)).toEqual(ids(first, last));
	});

	test("staff see only what their units sell, and so does the filter by unit", async () => {
		const { company, manager, otherUnit, owner, unit } = panel;
		const [here, there] = [await tag(company), await tag(company)];
		const sold = await create.product(company, { units: [unit] });
		const elsewhere = await create.product(company, { units: [otherUnit] });
		await prisma.productTag.createMany({
			data: [
				{ productId: sold.id, tagId: here.id },
				{ productId: elsewhere.id, tagId: there.id },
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

describe("POST /tags", () => {
	const add = "POST /tags";

	test("a manager creates it in the own company", async () => {
		const { company, manager } = panel;
		const body = { availableFrom: "18:00", color: "#FF8800", name: "Noite" };
		const answer = await manager.call(add, { body });
		expect(answer).toMatchObject({ body, status: 200 });
		expect(await stored(answer.body.id)).toMatchObject({ ...body, companyId: company.id });
	});

	test("without a name, with an invalid color or time, or without permission nothing is saved", async () => {
		const { attendant, manager, statuses } = panel;
		const before = await prisma.tag.count();
		const name = "Promoção";
		for (const body of [
			{ color: "#22c55e" },
			{ name: "" },
			{ color: "green", name },
			{ availableUntil: "8h", name },
		])
			expect((await manager.call(add, { body })).status).toBe(422);
		expect(await statuses(add, { body: { name } }, attendant)).toEqual([401, 403]);
		expect(await prisma.tag.count()).toBe(before);
	});
});

describe("PATCH /tags/{tagId}", () => {
	const edit = "PATCH /tags/{tagId}";

	test("changes the given fields and keeps the others", async () => {
		const { company, manager } = panel;
		const { color, id: tagId } = await tag(company);
		const body = { availableUntil: "15:00", name: "Só no almoço" };
		expect(await manager.call(edit, { body, params: { tagId } })).toMatchObject({ body, status: 200 });
		expect(await stored(tagId)).toMatchObject({ ...body, color });
	});

	test("an invalid change, another company or a refused person changes nothing", async () => {
		const { attendant, company, foreign, manager, statuses } = panel;
		const [own, strange] = [await tag(company), await tag(foreign)];
		const body = { name: "Trocada" };
		expect((await manager.call(edit, { body: { color: "#fff" }, params: { tagId: own.id } })).status).toBe(
			422,
		);
		expect(await manager.call(edit, { body, params: { tagId: strange.id } })).toMatchObject(missing);
		expect(await statuses(edit, { body, params: { tagId: own.id } }, attendant)).toEqual([401, 403]);
		expect(await stored(own.id)).toEqual(own);
		expect(await stored(strange.id)).toEqual(strange);
	});
});

describe("DELETE /tags/{tagId}", () => {
	const remove = "DELETE /tags/{tagId}";

	test("removes the tag and keeps its products", async () => {
		const { company, manager } = panel;
		const { id: tagId } = await tag(company);
		const product = await create.product(company);
		await prisma.productTag.create({ data: { productId: product.id, tagId } });
		expect((await manager.call(remove, { params: { tagId } })).status).toBe(200);
		expect(await stored(tagId)).toBeNull();
		expect(await prisma.product.count({ where: { id: product.id } })).toBe(1);
	});

	test("another company or a refused person removes nothing", async () => {
		const { attendant, company, foreign, manager, statuses } = panel;
		const [own, strange] = [await tag(company), await tag(foreign)];
		expect(await manager.call(remove, { params: { tagId: strange.id } })).toMatchObject(missing);
		expect(await statuses(remove, { params: { tagId: own.id } }, attendant)).toEqual([401, 403]);
		expect(await stored(own.id)).toEqual(own);
		expect(await stored(strange.id)).toEqual(strange);
	});
});
