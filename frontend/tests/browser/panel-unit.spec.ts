import coupons, { makeCoupon } from "./support/api/domains/coupons";
import { expect, openApp, test } from "./support/app";

for (const slow of [1, 2])
	test(`an owner starts with every unit, even when session answer ${slow} is slower than the units`, async ({
		page,
	}) => {
		const app = await openApp(page, { role: "owner", units: ["centro", "praia"] });
		app.api.state(coupons).coupons = [makeCoupon({ code: "PRAIA", unitId: app.unitId("praia") })];
		const session = { createdAt: "2026-01-01T12:00:00.000Z", expiresAt: "2099-01-01T00:00:00.000Z" };
		let reads = 0;
		app.api.override("GET /auth/get-session", async () => {
			if (++reads === slow) await new Promise(resolve => setTimeout(resolve, 1500));
			return {
				session: { ...session, id: "session", token: "token", updatedAt: session.createdAt, userId: "user" },
				user: {
					companyId: app.company.slug,
					createdAt: session.createdAt,
					email: "owner@padaria-aurora.test",
					emailVerified: true,
					id: "user",
					name: "Pessoa owner",
					role: "owner",
					updatedAt: session.createdAt,
				},
			};
		});
		await app.goto("/admin/coupons");
		await expect(page.getByRole("row", { name: /PRAIA/ })).toBeVisible();
		await expect.poll(() => reads).toBeGreaterThanOrEqual(2);
	});
