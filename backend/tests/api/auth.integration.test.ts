import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Api, startApi } from "../support/api";
import { PASSWORD, prisma } from "../support/factories";

let api: Api;
beforeAll(async () => {
	api = await startApi();
}, 90_000);
afterAll(() => api?.stop());

describe("POST /auth/set-password", () => {
	const newPassword = "chosen-by-the-customer";
	const setPassword = "POST /auth/set-password";

	test("the current password is replaced by the new one", async () => {
		const { call, user } = await api.asCustomer();
		const { status } = await call(setPassword, { body: { currentPassword: PASSWORD, newPassword } });
		expect(status).toBe(200);
		expect((await api.signIn(user.email, newPassword)).cookie).toBeTruthy();
		await expect(api.signIn(user.email)).rejects.toThrow("401");
	});

	test("a missing or wrong current password changes nothing", async () => {
		const { call, user } = await api.asCustomer();
		const missing = await call(setPassword, { body: { currentPassword: "", newPassword } });
		expect(missing).toMatchObject({ body: { error: "CURRENT_PASSWORD_REQUIRED" }, status: 400 });
		const wrong = await call(setPassword, { body: { currentPassword: "not-the-password", newPassword } });
		expect(wrong.status).toBe(400);
		expect((await api.signIn(user.email)).cookie).toBeTruthy();
	});

	test("an account without a password gets its first one", async () => {
		const { call, user } = await api.asCustomer();
		await prisma.account.deleteMany({ where: { userId: user.id } });
		const { status } = await call(setPassword, { body: { currentPassword: "", newPassword } });
		expect(status).toBe(200);
		expect((await api.signIn(user.email, newPassword)).cookie).toBeTruthy();
	});

	test("nobody signed in is refused", async () => {
		const { status } = await api.visitor.call(setPassword, {
			body: { currentPassword: PASSWORD, newPassword },
		});
		expect(status).toBe(401);
	});
});
