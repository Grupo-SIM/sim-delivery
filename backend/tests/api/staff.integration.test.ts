import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Caller } from "../support/api";
import * as create from "../support/factories";
import { PASSWORD, prisma } from "../support/factories";
import { ids, listed, type Panel, startPanel } from "../support/panel";
import { until } from "../support/server";

let panel: Panel;
let kitchen: Caller;
beforeAll(async () => {
	panel = await startPanel();
	kitchen = await panel.api.as("kitchen", { units: [panel.unit] });
}, 90_000);
afterAll(() => panel?.stop());

const member = (role: Parameters<typeof create.staff>[1], units: { id: string }[], name?: string) =>
	create.staff(panel.company, role, { units, ...(name ? { name } : {}) });
const stored = async (id: string) => {
	const user = await prisma.user.findUnique({ include: { staffUnits: true }, where: { id } });
	return user && { role: user.role, unitIds: user.staffUnits.map(({ unitId }) => unitId).sort() };
};
const email = () => `${crypto.randomUUID()}@example.test`;
const missing = { body: { error: "STAFF_NOT_FOUND" }, status: 404 };

describe("GET /staff", () => {
	const list = "GET /staff";

	test("the owner sees the whole team by name, without customers or other companies", async () => {
		const { customer, foreign, foreignUnit, otherUnit, owner, unit } = panel;
		const last = await member("attendant", [unit], "Zélia");
		const first = await member("courier", [otherUnit], "Abel");
		const strange = await create.staff(foreign, "manager", { units: [foreignUnit] });
		const { body, status } = await owner.call(list);
		expect(status).toBe(200);
		expect(listed(body, last, first, strange, customer.user)).toEqual(ids(first, last));
		expect(body.find(({ id }: { id: string }) => id === first.id)).toEqual({
			createdAt: first.createdAt.toISOString(),
			email: first.email,
			id: first.id,
			name: "Abel",
			role: "courier",
			unitIds: [otherUnit.id],
		});
	});

	test("a manager and the filter by unit see the owner and who works in the unit", async () => {
		const { manager, otherUnit, owner, unit } = panel;
		const [here, there] = [await member("kitchen", [unit]), await member("kitchen", [otherUnit])];
		expect(listed((await manager.call(list)).body, here, there, owner.user).sort()).toEqual(
			ids(here, owner.user).sort(),
		);
		const filtered = await owner.call(list, { query: { unitId: otherUnit.id } });
		expect(listed(filtered.body, here, there)).toEqual([there.id]);
	});

	test("an attendant sees the kitchen and couriers of the assigned units, never managers", async () => {
		const { api, otherUnit, unit } = panel;
		const attendant = await api.as("attendant", { units: [unit] });
		const cook = await member("kitchen", [unit]);
		const courier = await member("courier", [unit]);
		const boss = await member("manager", [unit]);
		const elsewhere = await member("courier", [otherUnit]);
		const { body, status } = await attendant.call(list, { query: { unitId: unit.id } });
		expect(status).toBe(200);
		expect(listed(body, cook, courier, boss, elsewhere)).toEqual(ids(cook, courier));
		expect((await attendant.call(list, { query: { unitId: otherUnit.id } })).status).toBe(403);
	});

	test("nobody signed in, customers and staff of another unit are refused", async () => {
		const { customer, manager, otherUnit, statuses } = panel;
		expect(await statuses(list, { query: { unitId: otherUnit.id } }, customer, manager)).toEqual([
			401, 403, 403,
		]);
	});
});

describe("GET /staff/couriers", () => {
	const list = "GET /staff/couriers";

	test("an attendant sees the couriers of the assigned units", async () => {
		const { attendant, foreign, otherUnit, owner, unit } = panel;
		const [here, there] = [await member("courier", [unit]), await member("courier", [otherUnit])];
		const [cook, strange] = [await member("kitchen", [unit]), await create.staff(foreign, "courier")];
		const { body, status } = await attendant.call(list);
		expect(status).toBe(200);
		expect(listed(body, here, there, cook, strange)).toEqual([here.id]);
		const filtered = await owner.call(list, { query: { unitId: otherUnit.id } });
		expect(listed(filtered.body, here, there, cook, strange)).toEqual([there.id]);
	});

	test("couriers, the kitchen and staff of another unit are refused", async () => {
		const { attendant, courier, otherUnit, statuses } = panel;
		expect(await statuses(list, {}, courier, kitchen)).toEqual([401, 403, 403]);
		expect((await attendant.call(list, { query: { unitId: otherUnit.id } })).status).toBe(403);
	});
});

describe("POST /staff", () => {
	const invite = "POST /staff";

	test("a manager invites somebody to the unit, who signs in with the given password", async () => {
		const { api, company, manager, unit } = panel;
		const body = { email: email(), name: "Ana", password: PASSWORD, role: "attendant", unitIds: [unit.id] };
		const answer = await manager.call(invite, { body });
		const { password: _, ...shown } = body;
		expect(answer).toMatchObject({ body: shown, status: 200 });
		expect(answer.body).not.toHaveProperty("password");
		expect(await prisma.user.findUnique({ where: { id: answer.body.id } })).toMatchObject({
			companyId: company.id,
			role: "attendant",
		});
		const invited = await api.signIn(body.email);
		expect((await invited.call("GET /me", { record: false })).body.role).toBe("attendant");
	});

	test("without a password the person receives a link to choose one", async () => {
		const { api, company, owner, unit } = panel;
		const address = email();
		const body = { email: address, name: "Bia", role: "courier", unitIds: [unit.id] };
		expect((await owner.call(invite, { body })).status).toBe(200);
		const mail = await until("the invitation", () => api.backend.mail.mails.find(({ to }) => to === address));
		expect(mail.content).toContain(`${company.siteUrl}/reset-password`);
	});

	test("an owner has no units, and everybody else needs at least one", async () => {
		const { company, owner } = panel;
		const partner = await owner.call(invite, { body: { email: email(), name: "Sócia", role: "owner" } });
		expect(await stored(partner.body.id)).toEqual({ role: "owner", unitIds: [] });
		const body = { email: email(), name: "Caio", role: "kitchen", unitIds: [] };
		expect(await owner.call(invite, { body })).toMatchObject({
			body: { error: "COURIER_UNIT_REQUIRED" },
			status: 422,
		});
		expect(await prisma.user.count({ where: { companyId: company.id, email: body.email } })).toBe(0);
	});

	test("an email in use, an invalid invitation or a unit out of reach creates no account", async () => {
		const { attendant, customer, foreignUnit, manager, otherUnit, owner, statuses, unit } = panel;
		const before = await prisma.user.count();
		const valid = { email: email(), name: "Davi", role: "kitchen", unitIds: [unit.id] };
		expect(await manager.call(invite, { body: { ...valid, email: customer.user.email } })).toMatchObject({
			body: { error: "EMAIL_TAKEN" },
			status: 409,
		});
		for (const change of [{ email: "davi" }, { name: "" }, { password: "12345" }, { role: "superAdmin" }])
			expect((await manager.call(invite, { body: { ...valid, ...change } })).status).toBe(422);
		const at = (...unitIds: string[]) => ({ body: { ...valid, unitIds } });
		expect((await manager.call(invite, at(unit.id, otherUnit.id))).status).toBe(403);
		expect(await owner.call(invite, at(foreignUnit.id))).toMatchObject({
			body: { error: "UNIT_NOT_FOUND" },
			status: 404,
		});
		expect(await statuses(invite, { body: valid }, attendant, kitchen)).toEqual([401, 403, 403]);
		expect(await prisma.user.count()).toBe(before);
	});

	test("the email in use is recognized whatever its case", async () => {
		const { manager, unit } = panel;
		const { email: taken } = await member("kitchen", [unit]);
		const before = await prisma.user.count();
		const body = { email: taken.toUpperCase(), name: "Davi", role: "kitchen", unitIds: [unit.id] };
		expect(await manager.call(invite, { body })).toMatchObject({
			body: { error: "EMAIL_TAKEN" },
			status: 409,
		});
		expect(await prisma.user.count()).toBe(before);
	});

	test("only the owner invites other owners", async () => {
		const { api, manager, unit } = panel;
		const unitOwner = await api.as("unitOwner", { units: [unit] });
		const before = await prisma.user.count();
		for (const role of ["owner", "unitOwner"])
			for (const caller of [manager, unitOwner]) {
				const body = { email: email(), name: "Eva", role, unitIds: [unit.id] };
				expect((await caller.call(invite, { body })).status).toBe(403);
			}
		expect(await prisma.user.count()).toBe(before);
	});
});

describe("PUT /staff/{staffId}/units", () => {
	const assign = "PUT /staff/{staffId}/units";
	const to = ({ id: staffId }: { id: string }, ...units: { id: string }[]) => ({
		body: { unitIds: ids(...units) },
		params: { staffId },
	});

	test("the owner replaces the units; a manager leaves the ones not assigned as they are", async () => {
		const { company, otherUnit, owner, unit } = panel;
		const cook = await member("kitchen", [unit]);
		expect(await owner.call(assign, to(cook, otherUnit))).toMatchObject({
			body: { unitIds: [otherUnit.id] },
			status: 200,
		});
		expect(await stored(cook.id)).toEqual({ role: "kitchen", unitIds: [otherUnit.id] });
		const another = await create.unit(company);
		const manager = await panel.api.as("manager", { units: [unit, another] });
		const shared = await member("attendant", [unit, otherUnit]);
		expect((await manager.call(assign, to(shared, another))).status).toBe(200);
		expect((await stored(shared.id))?.unitIds).toEqual(ids(otherUnit, another).sort());
	});

	test("an attendant brings a cook of the unit to the units where both work, and no manager", async () => {
		const { api, company, unit } = panel;
		const another = await create.unit(company);
		const attendant = await api.as("attendant", { units: [unit, another] });
		const cook = await member("kitchen", [unit]);
		expect((await attendant.call(assign, to(cook, unit, another))).status).toBe(200);
		expect((await stored(cook.id))?.unitIds).toEqual(ids(unit, another).sort());
		const boss = await member("manager", [unit]);
		expect(await attendant.call(assign, to(boss, another))).toMatchObject(missing);
		expect((await stored(boss.id))?.unitIds).toEqual([unit.id]);
	});

	test("an empty list removes every unit of the person", async () => {
		const { owner } = panel;
		const cook = await member("kitchen", [panel.unit]);
		expect(
			(await owner.call(assign, { body: { unitIds: [] }, params: { staffId: cook.id } })).body,
		).toMatchObject({
			unitIds: [],
		});
		expect(await stored(cook.id)).toEqual({ role: "kitchen", unitIds: [] });
	});

	test("people and units out of reach stay as they are", async () => {
		const { attendant, foreign, foreignUnit, manager, otherUnit, owner, statuses, unit } = panel;
		const [here, there] = [await member("kitchen", [unit]), await member("kitchen", [otherUnit])];
		const strange = await create.staff(foreign, "kitchen", { units: [foreignUnit] });
		expect((await manager.call(assign, to(here, otherUnit))).status).toBe(403);
		expect((await attendant.call(assign, to(here, otherUnit))).status).toBe(403);
		expect(await manager.call(assign, to(there, unit))).toMatchObject(missing);
		expect(await owner.call(assign, to(strange, unit))).toMatchObject(missing);
		expect(await owner.call(assign, to(here, foreignUnit))).toMatchObject({
			body: { error: "UNIT_NOT_FOUND" },
			status: 404,
		});
		expect((await owner.call(assign, { ...to(here), body: { unitIds: [""] } })).status).toBe(422);
		expect(await statuses(assign, to(here, unit), panel.courier, kitchen)).toEqual([401, 403, 403]);
		expect((await stored(here.id))?.unitIds).toEqual([unit.id]);
		expect((await stored(there.id))?.unitIds).toEqual([otherUnit.id]);
		expect((await stored(strange.id))?.unitIds).toEqual([foreignUnit.id]);
	});
});

describe("PATCH /staff/{staffId}", () => {
	const promote = "PATCH /staff/{staffId}";
	const to = ({ id: staffId }: { id: string }, role: string) => ({ body: { role }, params: { staffId } });

	test("a manager changes the role of who works in the unit", async () => {
		const cook = await member("kitchen", [panel.unit]);
		expect(await panel.manager.call(promote, to(cook, "attendant"))).toMatchObject({
			body: { role: "attendant", unitIds: [panel.unit.id] },
			status: 200,
		});
		expect(await stored(cook.id)).toEqual({ role: "attendant", unitIds: [panel.unit.id] });
	});

	test("nobody becomes an owner, and people out of reach keep their role", async () => {
		const { attendant, foreign, manager, otherUnit, owner, statuses, unit } = panel;
		const [here, there] = [await member("kitchen", [unit]), await member("kitchen", [otherUnit])];
		const strange = await create.staff(foreign, "kitchen");
		for (const role of ["owner", "unitOwner", "superAdmin", "customer"])
			expect((await owner.call(promote, to(here, role))).status).toBe(422);
		expect(await manager.call(promote, to(there, "courier"))).toMatchObject(missing);
		expect(await owner.call(promote, to(strange, "courier"))).toMatchObject(missing);
		expect(await manager.call(promote, to(owner.user, "courier"))).toMatchObject(missing);
		expect(await owner.call(promote, to(panel.customer.user, "courier"))).toMatchObject(missing);
		expect(await statuses(promote, to(here, "courier"), attendant)).toEqual([401, 403]);
		for (const { id } of [here, there, strange]) expect((await stored(id))?.role).toBe("kitchen");
		expect((await stored(owner.user.id))?.role).toBe("owner");
		expect((await stored(panel.customer.user.id))?.role).toBe("customer");
	});
});

describe("DELETE /staff/{staffId}", () => {
	const remove = "DELETE /staff/{staffId}";
	const who = ({ id: staffId }: { id: string }) => ({ params: { staffId } });

	test("a manager removes who works in the unit, who can no longer sign in", async () => {
		const cook = await member("kitchen", [panel.unit]);
		expect((await panel.manager.call(remove, who(cook))).status).toBe(200);
		expect(await stored(cook.id)).toBeNull();
		await expect(panel.api.signIn(cook.email)).rejects.toThrow("401");
	});

	test("a courier with deliveries is not removed and keeps the history", async () => {
		const { company, owner, unit } = panel;
		const courier = await member("courier", [unit]);
		const customer = await create.customer(company);
		const { id: orderId } = await create.order({ customer, unit });
		await prisma.delivery.create({
			data: { companyId: company.id, courierId: courier.id, orderId, unitId: unit.id },
		});
		expect(await owner.call(remove, who(courier))).toMatchObject({
			body: { error: "STAFF_HAS_HISTORY" },
			status: 409,
		});
		expect(await stored(courier.id)).toMatchObject({ role: "courier" });
	});

	test("people out of reach and owners stay", async () => {
		const { attendant, foreign, manager, otherUnit, owner, statuses, unit } = panel;
		const [here, there] = [await member("kitchen", [unit]), await member("kitchen", [otherUnit])];
		const strange = await create.staff(foreign, "kitchen");
		const partner = await member("owner", []);
		expect(await manager.call(remove, who(there))).toMatchObject(missing);
		for (const person of [strange, partner, panel.customer.user])
			expect(await owner.call(remove, who(person))).toMatchObject(missing);
		expect(await statuses(remove, who(here), attendant)).toEqual([401, 403]);
		for (const { id } of [here, there, strange, partner, panel.customer.user])
			expect(await stored(id)).not.toBeNull();
	});
});
