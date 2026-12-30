import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as create from "../support/factories";
import { prisma } from "../support/factories";
import { ids, listed, type Panel, startPanel } from "../support/panel";

let panel: Panel;
beforeAll(async () => {
	panel = await startPanel();
}, 90_000);
afterAll(() => panel?.stop());

let sequence = 0;
const coupon = (
	company: { id: string },
	data: { active?: boolean; code?: string; createdAt?: Date; unitId?: string } = {},
) =>
	prisma.coupon.create({
		data: { code: `CUPOM${++sequence}`, companyId: company.id, type: "percent", value: 10, ...data },
	});
const stored = (id: string) => prisma.coupon.findUnique({ where: { id } });
const missing = { body: { error: "COUPON_NOT_FOUND" }, status: 404 };

describe("GET /coupons", () => {
	const list = "GET /coupons";

	test("active ones come first, the newest on top, without other companies", async () => {
		const { company, foreign, owner } = panel;
		const [older, newer, inactive, strange] = [
			await coupon(company, { createdAt: new Date("2026-01-01") }),
			await coupon(company, { createdAt: new Date("2026-02-01") }),
			await coupon(company, { active: false }),
			await coupon(foreign),
		];
		const { body, status } = await owner.call(list);
		expect(status).toBe(200);
		expect(listed(body, older, newer, inactive, strange)).toEqual(ids(newer, older, inactive));
	});

	test("staff and the filter by unit see the ones of the unit and of the whole company", async () => {
		const { company, manager, otherUnit, owner, unit } = panel;
		const [here, there, everywhere] = [
			await coupon(company, { createdAt: new Date("2026-03-01"), unitId: unit.id }),
			await coupon(company, { createdAt: new Date("2026-03-02"), unitId: otherUnit.id }),
			await coupon(company, { createdAt: new Date("2026-03-03") }),
		];
		const own = await manager.call(list);
		expect(listed(own.body, here, there, everywhere)).toEqual(ids(everywhere, here));
		const filtered = await owner.call(list, { query: { unitId: otherUnit.id } });
		expect(listed(filtered.body, here, there, everywhere)).toEqual(ids(everywhere, there));
	});

	test("nobody signed in and staff of another unit are refused", async () => {
		const { manager, otherUnit, statuses } = panel;
		expect(await statuses(list, { query: { unitId: otherUnit.id } }, manager)).toEqual([401, 403]);
	});
});

describe("POST /coupons", () => {
	const add = "POST /coupons";

	test("a manager creates one for the assigned unit", async () => {
		const { company, manager, unit } = panel;
		const [category, product] = await Promise.all([
			prisma.category.create({ data: { companyId: company.id, name: "Doces" } }),
			create.product(company, { units: [unit] }),
		]);
		const body = {
			categoryIds: [category.id],
			code: "natal10",
			expiresAt: "2027-01-01T03:00:00.000Z",
			maxUses: 50,
			maxUsesPerCustomer: 2,
			minOrderCents: 3000,
			productIds: [product.id],
			type: "fixed",
			unitId: unit.id,
			value: 1000,
		};
		const answer = await manager.call(add, { body });
		expect(answer).toMatchObject({ body: { ...body, code: "NATAL10" }, status: 200 });
		expect(await stored(answer.body.id)).toMatchObject({
			...body,
			active: true,
			code: "NATAL10",
			companyId: company.id,
			expiresAt: new Date(body.expiresAt),
			usedCount: 0,
		});
	});

	test("the code is refused when the company already has it, and free when another one does", async () => {
		const { company, foreign, owner } = panel;
		const [own, strange] = [await coupon(company), await coupon(foreign)];
		const body = { type: "percent", value: 5 };
		expect(await owner.call(add, { body: { ...body, code: own.code.toLowerCase() } })).toMatchObject({
			body: { error: "CODE_TAKEN" },
			status: 409,
		});
		expect((await owner.call(add, { body: { ...body, code: strange.code } })).status).toBe(200);
	});

	test("an invalid coupon or a refused person saves nothing", async () => {
		const { attendant, manager, statuses } = panel;
		const before = await prisma.coupon.count();
		const valid = { code: "INVALIDO", type: "percent", value: 10 };
		for (const change of [
			{ code: "" },
			{ type: "free" },
			{ value: 0 },
			{ maxUses: 0 },
			{ expiresAt: "amanhã" },
		])
			expect((await manager.call(add, { body: { ...valid, ...change } })).status).toBe(422);
		expect(await statuses(add, { body: valid }, attendant)).toEqual([401, 403]);
		expect(await prisma.coupon.count()).toBe(before);
	});

	test("only the owner creates a coupon for the whole company", async () => {
		const { manager, owner } = panel;
		const body = { code: "EMPRESA", type: "percent", value: 10 };
		expect((await manager.call(add, { body })).status).toBe(403);
		expect((await owner.call(add, { body })).status).toBe(200);
	});

	test("a category or product of another company is refused, and nothing changes", async () => {
		const { company, foreign, manager } = panel;
		const foreignCategory = await prisma.category.create({
			data: { companyId: foreign.id, name: "Alheia" },
		});
		const foreignProduct = await create.product(foreign);
		const valid = { code: "ESCOPO", type: "percent", value: 10 };
		expect(await manager.call(add, { body: { ...valid, categoryIds: [foreignCategory.id] } })).toMatchObject({
			body: { error: "CATEGORY_NOT_FOUND" },
			status: 404,
		});
		expect(await manager.call(add, { body: { ...valid, productIds: [foreignProduct.id] } })).toMatchObject({
			body: { error: "PRODUCT_NOT_FOUND" },
			status: 404,
		});
		const own = await coupon(company);
		const edit = "PATCH /coupons/{couponId}";
		expect(
			await manager.call(edit, {
				body: { categoryIds: [foreignCategory.id] },
				params: { couponId: own.id },
			}),
		).toMatchObject({ body: { error: "CATEGORY_NOT_FOUND" }, status: 404 });
		expect(
			await manager.call(edit, {
				body: { productIds: [foreignProduct.id] },
				params: { couponId: own.id },
			}),
		).toMatchObject({ body: { error: "PRODUCT_NOT_FOUND" }, status: 404 });
		expect(await stored(own.id)).toEqual(own);
	});

	test("no coupon is created for a unit not assigned or of another company", async () => {
		const { foreignUnit, manager, otherUnit, owner } = panel;
		const before = await prisma.coupon.count();
		const body = { code: "ALHEIO", type: "percent", value: 10 };
		expect((await manager.call(add, { body: { ...body, unitId: otherUnit.id } })).status).toBe(403);
		expect(await owner.call(add, { body: { ...body, unitId: foreignUnit.id } })).toMatchObject({
			body: { error: "UNIT_NOT_FOUND" },
			status: 404,
		});
		expect(await prisma.coupon.count()).toBe(before);
	});
});

describe("PATCH /coupons/{couponId}", () => {
	const edit = "PATCH /coupons/{couponId}";

	test("changes the given fields and keeps the others", async () => {
		const { company, manager, unit } = panel;
		const { code, id: couponId, type } = await coupon(company, { unitId: unit.id });
		const body = { active: false, value: 25 };
		expect(await manager.call(edit, { body, params: { couponId } })).toMatchObject({ body, status: 200 });
		expect(await stored(couponId)).toMatchObject({ ...body, code, type, unitId: unit.id });
	});

	test("an invalid change, a taken code, another company or a refused person changes nothing", async () => {
		const { attendant, company, foreign, manager, statuses, unit } = panel;
		const own = await coupon(company, { unitId: unit.id });
		const [taken, strange] = [await coupon(company), await coupon(foreign)];
		const params = { couponId: own.id };
		const body = { value: 99 };
		expect((await manager.call(edit, { body: { value: 0 }, params })).status).toBe(422);
		expect(await manager.call(edit, { body: { code: taken.code }, params })).toMatchObject({
			body: { error: "CODE_TAKEN" },
			status: 409,
		});
		expect(await manager.call(edit, { body, params: { couponId: strange.id } })).toMatchObject(missing);
		expect(await statuses(edit, { body, params }, attendant)).toEqual([401, 403]);
		expect(await stored(own.id)).toEqual(own);
		expect(await stored(strange.id)).toEqual(strange);
	});

	test("a coupon of the whole company is only changed by the owner", async () => {
		const { company, manager, owner } = panel;
		const everywhere = await coupon(company);
		const body = { active: false };
		expect(await manager.call(edit, { body, params: { couponId: everywhere.id } })).toMatchObject(missing);
		expect(await stored(everywhere.id)).toEqual(everywhere);
		expect((await owner.call(edit, { body, params: { couponId: everywhere.id } })).status).toBe(200);
	});

	test("a coupon of a unit not assigned stays as it is, and none is moved there", async () => {
		const { company, foreignUnit, manager, otherUnit, owner, unit } = panel;
		const here = await coupon(company, { unitId: unit.id });
		const there = await coupon(company, { unitId: otherUnit.id });
		expect(
			await manager.call(edit, { body: { active: false }, params: { couponId: there.id } }),
		).toMatchObject(missing);
		const move = (unitId: string) => ({ body: { unitId }, params: { couponId: here.id } });
		expect((await manager.call(edit, move(otherUnit.id))).status).toBe(403);
		expect((await owner.call(edit, move(foreignUnit.id))).status).toBe(404);
		expect(await stored(here.id)).toEqual(here);
		expect(await stored(there.id)).toEqual(there);
	});
});

describe("DELETE /coupons/{couponId}", () => {
	const remove = "DELETE /coupons/{couponId}";

	test("removes the coupon and keeps the orders that used it", async () => {
		const { company, customer, manager, unit } = panel;
		const { id: couponId } = await coupon(company, { unitId: unit.id });
		const order = await create.order({ customer: customer.customer, unit }, { couponId });
		expect((await manager.call(remove, { params: { couponId } })).status).toBe(200);
		expect(await stored(couponId)).toBeNull();
		expect(await prisma.order.count({ where: { id: order.id } })).toBe(1);
	});

	test("another company or a refused person removes nothing", async () => {
		const { attendant, company, foreign, manager, statuses } = panel;
		const [own, strange] = [await coupon(company), await coupon(foreign)];
		expect(await manager.call(remove, { params: { couponId: strange.id } })).toMatchObject(missing);
		expect(await statuses(remove, { params: { couponId: own.id } }, attendant)).toEqual([401, 403]);
		expect(await stored(own.id)).toEqual(own);
		expect(await stored(strange.id)).toEqual(strange);
	});

	test("a coupon of the whole company is only removed by the owner", async () => {
		const { company, manager, owner } = panel;
		const everywhere = await coupon(company);
		expect(await manager.call(remove, { params: { couponId: everywhere.id } })).toMatchObject(missing);
		expect(await stored(everywhere.id)).toEqual(everywhere);
		expect((await owner.call(remove, { params: { couponId: everywhere.id } })).status).toBe(200);
	});

	test("a coupon of a unit not assigned is not removed", async () => {
		const { company, manager, otherUnit } = panel;
		const there = await coupon(company, { unitId: otherUnit.id });
		expect(await manager.call(remove, { params: { couponId: there.id } })).toMatchObject(missing);
		expect(await stored(there.id)).toEqual(there);
	});
});
