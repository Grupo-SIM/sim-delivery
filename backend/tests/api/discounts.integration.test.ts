import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as create from "../support/factories";
import { prisma } from "../support/factories";
import { ids, listed, type Panel, startPanel } from "../support/panel";

let panel: Panel;
beforeAll(async () => {
	panel = await startPanel();
}, 90_000);
afterAll(() => panel?.stop());

const discount = (company: { id: string }, data: { createdAt?: Date; unitIds?: string[] } = {}) =>
	prisma.discount.create({
		data: { companyId: company.id, kind: "real", name: "Semana", type: "percent", value: 10, ...data },
	});
const stored = (id: string) => prisma.discount.findUnique({ where: { id } });
const missing = { body: { error: "DISCOUNT_NOT_FOUND" }, status: 404 };

describe("GET /discounts", () => {
	const list = "GET /discounts";

	test("shows the newest first, without other companies", async () => {
		const { company, foreign, owner } = panel;
		const [older, newer, strange] = [
			await discount(company, { createdAt: new Date("2026-01-01") }),
			await discount(company, { createdAt: new Date("2026-02-01") }),
			await discount(foreign),
		];
		const { body, status } = await owner.call(list);
		expect(status).toBe(200);
		expect(listed(body, older, newer, strange)).toEqual(ids(newer, older));
	});

	test("inactive ones come first, the newest first in each group", async () => {
		const { company, owner } = panel;
		const [paused, active] = await Promise.all([
			discount(company, { createdAt: new Date("2026-04-01") }).then(row =>
				prisma.discount.update({ data: { active: false }, where: { id: row.id } }),
			),
			discount(company, { createdAt: new Date("2026-04-02") }),
		]);
		const { body } = await owner.call(list);
		const position = (id: string) => body.findIndex((row: { id: string }) => row.id === id);
		expect(position(paused.id)).toBeLessThan(position(active.id));
	});

	test("staff and the filter by unit see the ones of the unit and of every unit", async () => {
		const { company, manager, otherUnit, owner, unit } = panel;
		const [here, there, everywhere] = [
			await discount(company, { createdAt: new Date("2026-03-01"), unitIds: [unit.id] }),
			await discount(company, { createdAt: new Date("2026-03-02"), unitIds: [otherUnit.id] }),
			await discount(company, { createdAt: new Date("2026-03-03") }),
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

describe("POST /discounts", () => {
	const add = "POST /discounts";

	test("a manager creates one for the assigned unit", async () => {
		const { company, manager, unit } = panel;
		const product = await create.product(company, { units: [unit] });
		const body = {
			endsAt: "2027-02-01T03:00:00.000Z",
			kind: "fake",
			name: "Verão",
			productIds: [product.id],
			startsAt: "2027-01-01T03:00:00.000Z",
			type: "fixed",
			unitIds: [unit.id],
			value: 500,
		};
		const answer = await manager.call(add, { body });
		expect(answer).toMatchObject({ body, status: 200 });
		expect(await stored(answer.body.id)).toMatchObject({
			...body,
			active: true,
			companyId: company.id,
			endsAt: new Date(body.endsAt),
			startsAt: new Date(body.startsAt),
		});
	});

	test("an invalid value, type or period, or a refused person saves nothing", async () => {
		const { attendant, manager, statuses, unit } = panel;
		const before = await prisma.discount.count();
		const valid = { kind: "real", name: "Verão", type: "percent", unitIds: [unit.id], value: 10 };
		for (const change of [{ name: "" }, { kind: "maybe" }, { value: 0 }, { startsAt: "amanhã" }])
			expect((await manager.call(add, { body: { ...valid, ...change } })).status).toBe(422);
		expect(await manager.call(add, { body: { ...valid, value: 100 } })).toMatchObject({
			body: { error: "INVALID_DISCOUNT_VALUE" },
			status: 422,
		});
		const instant = "2027-01-01T03:00:00.000Z";
		expect(await manager.call(add, { body: { ...valid, endsAt: instant, startsAt: instant } })).toMatchObject(
			{ body: { error: "INVALID_DISCOUNT_PERIOD" }, status: 422 },
		);
		expect(await statuses(add, { body: valid }, attendant)).toEqual([401, 403]);
		expect(await prisma.discount.count()).toBe(before);
	});

	test("only the owner creates a discount for every unit", async () => {
		const { manager, owner } = panel;
		const body = { kind: "real", name: "Empresa toda", type: "percent", value: 10 };
		expect((await manager.call(add, { body })).status).toBe(403);
		expect((await owner.call(add, { body })).status).toBe(200);
	});

	test("no discount is created for a unit not assigned or of another company", async () => {
		const { foreignUnit, manager, otherUnit, owner, unit } = panel;
		const before = await prisma.discount.count();
		const forUnits = (...unitIds: string[]) => ({
			body: { kind: "real", name: "Alheio", type: "percent", unitIds, value: 10 },
		});
		expect((await manager.call(add, forUnits(unit.id, otherUnit.id))).status).toBe(403);
		expect(await owner.call(add, forUnits(unit.id, foreignUnit.id))).toMatchObject({
			body: { error: "UNIT_NOT_FOUND" },
			status: 404,
		});
		expect(await prisma.discount.count()).toBe(before);
	});
});

describe("PATCH /discounts/{discountId}", () => {
	const edit = "PATCH /discounts/{discountId}";

	test("changes the given fields and keeps the others", async () => {
		const { company, manager, unit } = panel;
		const { id: discountId, name } = await discount(company, { unitIds: [unit.id] });
		const body = { active: false, value: 30 };
		expect(await manager.call(edit, { body, params: { discountId } })).toMatchObject({ body, status: 200 });
		expect(await stored(discountId)).toMatchObject({ ...body, name, unitIds: [unit.id] });
	});

	test("an invalid change, another company or a refused person changes nothing", async () => {
		const { attendant, company, foreign, manager, statuses, unit } = panel;
		const [own, strange] = [await discount(company, { unitIds: [unit.id] }), await discount(foreign)];
		const params = { discountId: own.id };
		const body = { value: 50 };
		expect((await manager.call(edit, { body: { value: 0 }, params })).status).toBe(422);
		expect((await manager.call(edit, { body: { value: 100 }, params })).status).toBe(422);
		expect(await manager.call(edit, { body, params: { discountId: strange.id } })).toMatchObject(missing);
		expect(await statuses(edit, { body, params }, attendant)).toEqual([401, 403]);
		expect(await stored(own.id)).toEqual(own);
		expect(await stored(strange.id)).toEqual(strange);
	});

	test("a discount for every unit is only changed by the owner", async () => {
		const { company, manager, owner } = panel;
		const everywhere = await discount(company);
		expect(
			await manager.call(edit, { body: { active: false }, params: { discountId: everywhere.id } }),
		).toMatchObject(missing);
		expect(await stored(everywhere.id)).toEqual(everywhere);
		expect(
			(await owner.call(edit, { body: { active: false }, params: { discountId: everywhere.id } })).status,
		).toBe(200);
	});

	test("a discount of a unit not assigned stays as it is, and none is extended there", async () => {
		const { company, foreignUnit, manager, otherUnit, owner, unit } = panel;
		const here = await discount(company, { unitIds: [unit.id] });
		const there = await discount(company, { unitIds: [otherUnit.id] });
		expect(
			await manager.call(edit, { body: { active: false }, params: { discountId: there.id } }),
		).toMatchObject(missing);
		const extend = (unitId: string) => ({
			body: { unitIds: [unit.id, unitId] },
			params: { discountId: here.id },
		});
		expect((await manager.call(edit, extend(otherUnit.id))).status).toBe(403);
		expect((await owner.call(edit, extend(foreignUnit.id))).status).toBe(404);
		expect(await stored(here.id)).toEqual(here);
		expect(await stored(there.id)).toEqual(there);
	});
});

describe("DELETE /discounts/{discountId}", () => {
	const remove = "DELETE /discounts/{discountId}";

	test("removes the discount", async () => {
		const { company, manager, unit } = panel;
		const { id: discountId } = await discount(company, { unitIds: [unit.id] });
		expect((await manager.call(remove, { params: { discountId } })).status).toBe(200);
		expect(await stored(discountId)).toBeNull();
	});

	test("another company or a refused person removes nothing", async () => {
		const { attendant, company, foreign, manager, statuses } = panel;
		const [own, strange] = [await discount(company), await discount(foreign)];
		expect(await manager.call(remove, { params: { discountId: strange.id } })).toMatchObject(missing);
		expect(await statuses(remove, { params: { discountId: own.id } }, attendant)).toEqual([401, 403]);
		expect(await stored(own.id)).toEqual(own);
		expect(await stored(strange.id)).toEqual(strange);
	});

	test("a discount for every unit is only removed by the owner", async () => {
		const { company, manager, owner } = panel;
		const everywhere = await discount(company);
		expect(await manager.call(remove, { params: { discountId: everywhere.id } })).toMatchObject(missing);
		expect(await stored(everywhere.id)).toEqual(everywhere);
		expect((await owner.call(remove, { params: { discountId: everywhere.id } })).status).toBe(200);
	});

	test("a discount of a unit not assigned is not removed", async () => {
		const { company, manager, otherUnit } = panel;
		const there = await discount(company, { unitIds: [otherUnit.id] });
		expect(await manager.call(remove, { params: { discountId: there.id } })).toMatchObject(missing);
		expect(await stored(there.id)).toEqual(there);
	});
});
