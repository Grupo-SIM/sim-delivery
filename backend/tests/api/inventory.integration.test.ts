import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { prisma } from "../support/factories";
import { ids, listed, type Panel, startPanel } from "../support/panel";

let panel: Panel;
beforeAll(async () => {
	panel = await startPanel();
}, 90_000);
afterAll(() => panel?.stop());

let sequence = 0;
const item = (company: { id: string }, data: { active?: boolean; name?: string } = {}) =>
	prisma.inventoryItem.create({
		data: { companyId: company.id, name: `Insumo ${++sequence}`, unit: "gram", ...data },
	});
const stock = (unit: { id: string }, { id }: { id: string }, quantity: number, averageCostCents = 10) =>
	prisma.unitInventoryBalance.create({
		data: { averageCostCents, inventoryItemId: id, quantity, unitId: unit.id },
	});
const movement = (
	unit: { id: string },
	{ id }: { id: string },
	data: { createdAt?: Date; quantity?: number; reason?: string; type?: string } = {},
) =>
	prisma.inventoryMovement.create({
		data: {
			balanceAfter: 0,
			inventoryItemId: id,
			quantity: 5,
			reason: "",
			type: "entry",
			unitId: unit.id,
			...data,
		},
	});
const stored = (id: string) => prisma.inventoryItem.findUnique({ where: { id } });
const balance = async (unit: { id: string }, { id }: { id: string }) => {
	const row = await prisma.unitInventoryBalance.findUnique({
		where: { unitId_inventoryItemId: { inventoryItemId: id, unitId: unit.id } },
	});
	return row && { cost: Number(row.averageCostCents), quantity: Number(row.quantity) };
};

describe("GET /inventory/items", () => {
	const list = "GET /inventory/items";

	test("shows the ones of the company by name, filtered by state and by part of the name", async () => {
		const { company, foreign, owner } = panel;
		const [last, first, off, strange] = [
			await item(company, { name: "Queijo prato" }),
			await item(company, { name: "Queijo minas" }),
			await item(company, { active: false, name: "Queijo azul" }),
			await item(foreign, { name: "Queijo coalho" }),
		];
		const { body, status } = await owner.call(list, { query: { active: true, search: "QUEIJO" } });
		expect(status).toBe(200);
		expect(body.map(({ id }: { id: string }) => id)).toEqual([first.id, last.id]);
		const paused = await owner.call(list, { query: { active: false } });
		expect(listed(paused.body, last, first, off, strange)).toEqual([off.id]);
	});

	test("staff see every item of the company, while the stock stays in their units", async () => {
		const { attendant, company, manager, otherUnit, unit } = panel;
		const [here, there] = [await item(company), await item(company)];
		await stock(unit, here, 1);
		await stock(otherUnit, there, 1);
		for (const caller of [attendant, manager])
			expect(listed((await caller.call(list)).body, here, there)).toEqual(ids(here, there));
		const overview = await manager.call("GET /inventory/overview");
		const rows = overview.body.items.map(
			(row: { inventoryItemId: string; unitId: string }) => `${row.inventoryItemId}:${row.unitId}`,
		);
		expect(rows).toContain(`${here.id}:${unit.id}`);
		expect(rows).toContain(`${there.id}:${unit.id}`);
		expect(rows.every((row: string) => row.endsWith(`:${unit.id}`))).toBe(true);
	});

	test("nobody signed in, customers and an unknown state are refused", async () => {
		expect(await panel.statuses(list, {}, panel.customer)).toEqual([401, 403]);
		expect((await panel.owner.call(list, { query: { active: "maybe" } })).status).toBe(422);
	});
});

describe("POST /inventory/items", () => {
	const add = "POST /inventory/items";

	test("a manager registers it in the own company", async () => {
		const { company, manager } = panel;
		const answer = await manager.call(add, { body: { name: " Farinha ", unit: "gram" } });
		expect(answer).toMatchObject({ body: { active: true, name: "Farinha", unit: "gram" }, status: 200 });
		expect(await stored(answer.body.id)).toMatchObject({ companyId: company.id, name: "Farinha" });
	});

	test("an unknown measure, no name or no permission saves nothing", async () => {
		const { attendant, manager, statuses } = panel;
		const before = await prisma.inventoryItem.count();
		for (const body of [{ name: "Leite", unit: "liter" }, { name: "", unit: "gram" }, { unit: "gram" }])
			expect((await manager.call(add, { body })).status).toBe(422);
		expect(await statuses(add, { body: { name: "Leite", unit: "milliliter" } }, attendant)).toEqual([
			401, 403,
		]);
		expect(await prisma.inventoryItem.count()).toBe(before);
	});
});

describe("PATCH /inventory/items/{itemId}", () => {
	const edit = "PATCH /inventory/items/{itemId}";
	const on = ({ id: itemId }: { id: string }, body: object) => ({ body, params: { itemId } });

	test("renames it or switches it off", async () => {
		const own = await item(panel.company);
		const body = { active: false, name: "Fermento" };
		expect(await panel.manager.call(edit, on(own, body))).toMatchObject({ body, status: 200 });
		expect(await stored(own.id)).toMatchObject({ ...body, unit: own.unit });
	});

	test("a repeated name is refused with its own code", async () => {
		const own = await item(panel.company);
		expect(
			await panel.manager.call("POST /inventory/items", { body: { name: own.name, unit: "gram" } }),
		).toMatchObject({
			body: { error: "INVENTORY_ITEM_NAME_TAKEN" },
			status: 409,
		});
		const second = await item(panel.company);
		expect(await panel.manager.call(edit, on(second, { name: own.name }))).toMatchObject({
			body: { error: "INVENTORY_ITEM_NAME_TAKEN" },
			status: 409,
		});
	});

	test("an empty name, another company or a refused person changes nothing", async () => {
		const { attendant, company, foreign, manager, statuses } = panel;
		const [own, strange] = [await item(company), await item(foreign)];
		expect((await manager.call(edit, on(own, { name: "" }))).status).toBe(422);
		expect(await manager.call(edit, on(strange, { active: false }))).toMatchObject({
			body: { error: "INVENTORY_ITEM_NOT_FOUND" },
			status: 404,
		});
		expect(await statuses(edit, on(own, { active: false }), attendant)).toEqual([401, 403]);
		expect(await stored(own.id)).toEqual(own);
		expect(await stored(strange.id)).toEqual(strange);
	});
});

describe("settings of the stock", () => {
	const read = "GET /inventory/settings";
	const save = "PATCH /inventory/settings";
	const saved = ({ id: companyId }: { id: string }) =>
		prisma.inventorySettings.findUnique({ where: { companyId } });

	test("start with a default and are kept for the company", async () => {
		const { attendant, company, foreign, manager } = panel;
		const other = { consumptionWindowDays: 90, coverageTargetDays: 90 };
		await prisma.inventorySettings.create({ data: { ...other, companyId: foreign.id } });
		expect(await attendant.call(read)).toMatchObject({
			body: { consumptionWindowDays: 30, coverageTargetDays: 7 },
			status: 200,
		});
		const body = { consumptionWindowDays: 14, coverageTargetDays: 3 };
		expect(await manager.call(save, { body })).toMatchObject({ body, status: 200 });
		expect(await saved(company)).toMatchObject(body);
		expect((await attendant.call(read)).body).toMatchObject(body);
		expect(await saved(foreign)).toMatchObject(other);
	});

	test("a period out of range or a refused person changes nothing", async () => {
		const { attendant, company, customer, manager, statuses } = panel;
		const before = await saved(company);
		for (const change of [{ consumptionWindowDays: 0 }, { coverageTargetDays: 366 }]) {
			const body = { consumptionWindowDays: 10, coverageTargetDays: 10, ...change };
			expect((await manager.call(save, { body })).status).toBe(422);
		}
		const body = { consumptionWindowDays: 10, coverageTargetDays: 10 };
		expect(await statuses(save, { body }, attendant)).toEqual([401, 403]);
		expect(await statuses(read, {}, customer)).toEqual([401, 403]);
		expect(await saved(company)).toEqual(before);
	});
});

describe("GET /inventory/overview", () => {
	const overview = "GET /inventory/overview";
	const rows = (body: { items: { inventoryItemId: string; unitId: string }[] }, { id }: { id: string }) =>
		body.items.filter(({ inventoryItemId }) => inventoryItemId === id);

	test("shows the stock of the assigned units, with its value and the days it lasts", async () => {
		const { company, foreign, foreignUnit, manager, otherUnit, owner, unit } = panel;
		const [own, strange] = [await item(company), await item(foreign)];
		await Promise.all([stock(unit, own, 100), stock(otherUnit, own, 7), stock(foreignUnit, strange, 9)]);
		await movement(unit, own, { quantity: -30, type: "loss" });
		const settings = (await manager.call("GET /inventory/settings")).body;
		const { body, status } = await manager.call(overview);
		expect(status).toBe(200);
		expect(rows(body, own)).toMatchObject([
			{
				consumptionPerDay: 30 / settings.consumptionWindowDays,
				quantity: 100,
				unitId: unit.id,
				unitName: unit.name,
				valueCents: 1000,
			},
		]);
		expect(rows(body, strange)).toEqual([]);
		expect(rows((await owner.call(overview)).body, own)).toHaveLength(2);
		const filtered = await owner.call(overview, { query: { unitId: otherUnit.id } });
		expect(rows(filtered.body, own)).toMatchObject([{ quantity: 7, unitId: otherUnit.id }]);
	});

	test("filters by situation and by text", async () => {
		const { company, manager, unit } = panel;
		const [short, plenty] = [
			await item(company, { name: "Azeitona" }),
			await item(company, { name: "Azeite" }),
		];
		await Promise.all([stock(unit, short, -4), stock(unit, plenty, 50)]);
		const negative = await manager.call(overview, { query: { search: "azeit", status: "negative" } });
		expect(negative.body.items.map((row: { inventoryItemId: string }) => row.inventoryItemId)).toEqual([
			short.id,
		]);
		const found = await manager.call(overview, { query: { search: "azeit" } });
		expect(found.body.items).toHaveLength(2);
	});

	test("nobody signed in, customers, staff of another unit and an unknown filter are refused", async () => {
		const { attendant, customer, manager, otherUnit, statuses } = panel;
		expect(
			await statuses(overview, { query: { unitId: otherUnit.id } }, customer, attendant, manager),
		).toEqual([401, 403, 403, 403]);
		expect((await manager.call(overview, { query: { status: "high" } })).status).toBe(422);
	});
});

describe("GET /inventory/movements", () => {
	const list = "GET /inventory/movements";

	test("shows the newest first, filtered by item, type, reason and period", async () => {
		const { company, manager, unit } = panel;
		const own = await item(company);
		await stock(unit, own, 0);
		const older = await movement(unit, own, { createdAt: new Date("2026-01-01"), reason: "Compra semanal" });
		const newer = await movement(unit, own, { createdAt: new Date("2026-02-01"), type: "loss" });
		const find = async (query: Record<string, string>) => {
			const { body, status } = await manager.call(list, { query: { inventoryItemId: own.id, ...query } });
			return { found: body.map(({ id }: { id: string }) => id), status };
		};
		expect(await find({})).toEqual({ found: [newer.id, older.id], status: 200 });
		expect((await find({ type: "loss" })).found).toEqual([newer.id]);
		expect((await find({ search: "SEMANAL" })).found).toEqual([older.id]);
		expect((await find({ startDate: "2026-01-15" })).found).toEqual([newer.id]);
		expect((await find({ endDate: "2026-01-15" })).found).toEqual([older.id]);
	});

	test("staff and the filter by unit see only the ones of the unit, never of another company", async () => {
		const { attendant, company, foreign, foreignUnit, otherUnit, owner, unit } = panel;
		const [own, strange] = [await item(company), await item(foreign)];
		await Promise.all([stock(unit, own, 0), stock(otherUnit, own, 0), stock(foreignUnit, strange, 0)]);
		const [here, there] = [await movement(unit, own), await movement(otherUnit, own)];
		const abroad = await movement(foreignUnit, strange);
		expect(listed((await attendant.call(list)).body, here, there, abroad)).toEqual([here.id]);
		expect(listed((await owner.call(list)).body, here, there, abroad)).toHaveLength(2);
		const filtered = await owner.call(list, { query: { unitId: otherUnit.id } });
		expect(listed(filtered.body, here, there, abroad)).toEqual([there.id]);
	});

	test("invalid period dates are refused with their own code", async () => {
		const { manager } = panel;
		for (const query of [{ startDate: "amanhã" }, { endDate: "2026-13-45" }])
			expect(await manager.call(list, { query })).toMatchObject({
				body: { error: "INVALID_DATE" },
				status: 422,
			});
	});

	test("nobody signed in, customers, staff of another unit and an unknown type are refused", async () => {
		const { attendant, customer, manager, otherUnit, statuses } = panel;
		expect(await statuses(list, { query: { unitId: otherUnit.id } }, customer, attendant)).toEqual([
			401, 403, 403,
		]);
		expect((await manager.call(list, { query: { type: "gift" } })).status).toBe(422);
	});
});

describe("POST /inventory/movements", () => {
	const add = "POST /inventory/movements";
	const at = (unit: { id: string }, { id }: { id: string }, change: object = {}) => ({
		body: { inventoryItemId: id, quantity: 10, type: "entry", unitCostCents: 20, unitId: unit.id, ...change },
	});

	test("an entry averages the cost, a loss takes from the stock and a correction sets it", async () => {
		const { company, manager, unit } = panel;
		const own = await item(company);
		await stock(unit, own, 10);
		const entry = await manager.call(add, at(unit, own, { reason: " Compra " }));
		expect(entry).toMatchObject({
			body: {
				balanceAfter: 20,
				inventoryItemName: own.name,
				quantity: 10,
				reason: "Compra",
				unitName: unit.name,
			},
			status: 200,
		});
		expect(await prisma.inventoryMovement.findUnique({ where: { id: entry.body.id } })).toMatchObject({
			unitId: unit.id,
			userId: manager.user.id,
		});
		expect(await balance(unit, own)).toEqual({ cost: 15, quantity: 20 });
		await manager.call(add, at(unit, own, { quantity: 4, type: "loss", unitCostCents: undefined }));
		expect(await balance(unit, own)).toEqual({ cost: 15, quantity: 16 });
		await manager.call(add, at(unit, own, { quantity: 50, type: "adjustment", unitCostCents: undefined }));
		expect(await balance(unit, own)).toEqual({ cost: 15, quantity: 50 });
	});

	test("an invalid movement, another unit or company, or a refused person moves nothing", async () => {
		const { attendant, company, foreign, foreignUnit, manager, otherUnit, owner, statuses, unit } = panel;
		const [own, strange] = [await item(company), await item(foreign)];
		await Promise.all([stock(unit, own, 10), stock(otherUnit, own, 10), stock(foreignUnit, strange, 10)]);
		const before = await prisma.inventoryMovement.count();
		const required = { body: { error: "INVENTORY_ENTRY_COST_REQUIRED" }, status: 422 };
		expect(await manager.call(add, at(unit, own, { unitCostCents: undefined }))).toMatchObject(required);
		expect(await manager.call(add, at(unit, own, { quantity: 0 }))).toMatchObject(required);
		for (const change of [{ type: "gift" }, { quantity: "many" }, { unitCostCents: -1 }])
			expect((await manager.call(add, at(unit, own, change))).status).toBe(422);
		expect((await manager.call(add, at(otherUnit, own))).status).toBe(403);
		const outside = { body: { error: "INVENTORY_SCOPE_INVALID" }, status: 404 };
		expect(await owner.call(add, at(unit, strange))).toMatchObject(outside);
		expect(await owner.call(add, at(foreignUnit, own))).toMatchObject(outside);
		expect(await statuses(add, at(unit, own), attendant)).toEqual([401, 403]);
		expect(await prisma.inventoryMovement.count()).toBe(before);
		const untouched = { cost: 10, quantity: 10 };
		expect(await balance(unit, own)).toEqual(untouched);
		expect(await balance(otherUnit, own)).toEqual(untouched);
		expect(await balance(foreignUnit, strange)).toEqual(untouched);
	});
});
