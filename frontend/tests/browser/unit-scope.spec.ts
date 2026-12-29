import auth from "./support/api/domains/auth";
import orders, { makeOrder } from "./support/api/domains/orders";
import { type App, expect, openApp, test } from "./support/app";
import { orderCard } from "./support/orders-board";

/** The unit filter of the panel, which every screen shares. */

/** The guard of the route reads the session first; the page learns who is signed in only on the second reading. */
function slowSession(app: App) {
	let readings = 0;
	app.api.override("GET /auth/get-session", async (request, _, context) => {
		if (readings++) await new Promise(resolve => setTimeout(resolve, 1000));
		return auth.handlers["GET /auth/get-session"]!(request, context.state(auth), context);
	});
}

test("the orders of the first unit are never asked for while the session of an owner loads", async ({
	page,
}) => {
	const app = await openApp(page, { role: "owner", units: ["centro", "praia"] });
	slowSession(app);
	app.api.state(orders).orders = [
		makeOrder(app.company),
		makeOrder(app.company, { displayNumber: 43, id: "b", unitId: app.unitId("praia") }),
	];
	await app.goto("/admin/orders");
	await expect(page.getByText("Faturamento")).toBeVisible();
	await expect(orderCard(app, 42)).toBeVisible();
	await expect(orderCard(app, 43)).toBeVisible();
	expect(app.api.callsTo("GET /orders").map(call => call.query.get("unitId"))).not.toContain(app.unitId());
});
