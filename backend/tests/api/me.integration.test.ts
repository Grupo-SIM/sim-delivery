import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Api, startApi } from "../support/api";
import * as create from "../support/factories";

let api: Api;
beforeAll(async () => {
	api = await startApi();
}, 90_000);
afterAll(() => api?.stop());

const me = "GET /me";

test("the panel learns the company, the role and the assigned units of the account", async () => {
	const [assigned, second] = [await create.unit(api.company), await create.unit(api.company)];
	await create.unit(api.company);
	const manager = await api.as("manager", { units: [assigned, second] });
	const { body, status } = await manager.call(me);
	expect(status).toBe(200);
	expect({ ...body, unitIds: body.unitIds.sort() }).toEqual({
		companyId: api.company.id,
		role: "manager",
		unitIds: [assigned.id, second.id].sort(),
		userId: manager.user.id,
	});
	const owner = await api.as("owner");
	expect((await owner.call(me)).body).toMatchObject({ role: "owner", unitIds: [], userId: owner.user.id });
});

test("the platform administrator works in the company of the store", async () => {
	const { call } = await api.as("superAdmin");
	expect((await call(me)).body).toMatchObject({ companyId: api.company.id, role: "superAdmin" });
});

test("staff of another company are refused, even with a unit assigned here", async () => {
	const other = await create.company();
	const outsider = await create.staff(other, "owner", { units: [await create.unit(api.company)] });
	const { call } = await api.signIn(outsider.email);
	expect(await call(me)).toMatchObject({ body: { error: "FORBIDDEN" }, status: 403 });
});

test("a customer has no panel, and nobody signed in is refused", async () => {
	expect((await (await api.asCustomer()).call(me)).status).toBe(403);
	expect((await api.visitor.call(me)).status).toBe(401);
});
