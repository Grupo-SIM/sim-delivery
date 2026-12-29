import coupons, { makeCoupon } from "./support/api/domains/coupons";
import { companies, expect, horizontalOverflow, openApp, test } from "./support/app";

/**
 * The support itself: a simulated API that keeps state and the checks every spec relies on. A check that never fails
 * would go unnoticed, so each one is provoked here and its report is emptied before the test ends.
 */
const [company] = companies;

test("a change made on the screen is there after reloading", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto("/admin/coupons");
	const row = page.getByRole("row", { name: /BEMVINDO10/ });
	await expect(row).toBeVisible();
	await row.getByRole("button", { name: "Desativar" }).press("Enter");
	await expect(row).toContainText("Inativo");

	await page.reload();
	await expect(row).toContainText("Inativo");
	expect(app.api.callsTo("PATCH /coupons/{couponId}").map(call => call.body)).toEqual([{ active: false }]);
});

test("the state prepared by a test is what the screen lists, limited to the assigned units", async ({
	page,
}) => {
	const app = await openApp(page, { assignedUnits: ["praia"], role: "manager", units: ["centro", "praia"] });
	app.api.state(coupons).coupons = [
		makeCoupon({ code: "CENTRO", id: "a", unitId: app.unitId("centro") }),
		makeCoupon({ code: "PRAIA", id: "b", unitId: app.unitId("praia") }),
	];
	await app.goto("/admin/coupons");
	await expect(page.getByRole("row", { name: /PRAIA/ })).toBeVisible();
	await expect(page.getByRole("row", { name: /CENTRO/ })).toBeHidden();
});

test("a visitor is sent to the sign-in screen", async ({ page }) => {
	const app = await openApp(page, { role: "visitor" });
	await app.goto("/admin/coupons");
	await expect(page).toHaveURL(`${app.origin}/identify`);
});

test("an operation can be held and can fail", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const release = app.api.hold("GET /coupons");
	const recover = app.api.fail("GET /coupons", 500);
	await app.goto("/admin/coupons");
	await expect(page.getByRole("heading", { name: "Cupons" })).toBeVisible();
	await expect(page.getByText("Não foi possível carregar os cupons.")).toBeHidden();
	release();
	await expect(page.getByText("Não foi possível carregar os cupons.")).toBeVisible({ timeout: 15_000 });
	recover();
	await page.reload();
	await expect(page.getByRole("row", { name: /BEMVINDO10/ })).toBeVisible();
});

test("answers and bodies outside the contract are reported", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.override("GET /coupons", () => [{ ...makeCoupon(), active: "yes", renamed: 1 }]);
	await app.goto("/admin/coupons");
	await expect(page.getByRole("row", { name: /BEMVINDO10/ })).toBeVisible();
	expect(app.problems.splice(0)[0]).toMatch(/^GET \/coupons was answered 200 with 0\.active: /);

	app.api.override("GET /coupons", () => [{ ...makeCoupon(), renamed: 1 }]);
	await page.reload();
	await expect(page.getByRole("row", { name: /BEMVINDO10/ })).toBeVisible();
	expect(app.problems.splice(0)[0]).toBe("GET /coupons was answered 200 with 0.renamed: not in the contract");

	const post = (path: string, body: object) =>
		page.evaluate(
			([url, text]) =>
				fetch(url!, { body: text, headers: { "content-type": "application/json" }, method: "POST" }).then(
					response => response.status,
				),
			[`https://api.${company.domain}${path}`, JSON.stringify(body)],
		);
	await post("/coupons/", { code: "NOVO", type: "percentage", value: 5 });
	expect(app.problems.splice(0)[0]).toMatch(/^POST \/coupons was sent type: /);
	await post("/orders/fees/quote", {
		items: [{ quantity: 1, unitProductId: "item" }],
		slug: "another-company",
		unitSlug: "centro",
	});
	expect(app.problems.splice(0)).toEqual([
		'POST /orders/fees/quote was sent slug: "another-company" is not the company of the page',
	]);
	expect(await post("/coupons/unknown/route", {})).toBe(404);
	expect(app.problems.splice(0)).toEqual(["Unexpected request: POST /coupons/unknown/route"]);
	await expect(async () => app.api.fail("GET /cupons", 500)).rejects.toThrow('no operation "GET /cupons"');
});

test("console errors, uncaught errors and horizontal scroll are reported", async ({ page }) => {
	const app = await openApp(page);
	await app.goto("/privacidade");
	await expect(page.getByRole("heading").first()).toBeVisible();
	expect(await horizontalOverflow(page)).toEqual([]);

	await page.evaluate(() => {
		console.error("something broke");
		setTimeout(() => {
			throw new Error("nobody caught this");
		});
	});
	await expect.poll(() => app.problems.length).toBe(2);
	const problems = app.problems.splice(0).join("\n");
	expect(problems).toContain("Console error: something broke");
	expect(problems).toContain("nobody caught this");

	await page.evaluate(() => {
		const wide = document.createElement("div");
		wide.id = "wide";
		wide.style.cssText = "height:1px;width:3000px";
		document.querySelector("main")!.append(wide);
	});
	expect((await horizontalOverflow(page)).length).toBeGreaterThan(0);
	await page.evaluate(() => document.getElementById("wide")!.remove());
});

test("server-sent events reach the page until the stream drops", async ({ page }) => {
	const app = await openApp(page);
	await app.goto("/privacidade");
	await page.evaluate(origin => {
		const received: string[] = [];
		const source = new EventSource(`${origin}/orders/events?unitId=1`);
		source.addEventListener("orders-changed", event => received.push(event.data));
		source.onerror = () => received.push("dropped");
		Object.assign(window, { received });
	}, `https://api.${company.domain}`);
	await app.events.emit("/orders/events", "orders-changed", { id: "order" });
	expect(await app.events.open("/orders/events")).toEqual([
		`https://api.${company.domain}/orders/events?unitId=1`,
	]);
	await app.events.drop("/orders/events");
	expect(await page.evaluate(() => (window as unknown as { received: string[] }).received)).toEqual([
		'{"id":"order"}',
		"dropped",
	]);
	expect(await app.events.open("/orders/events")).toEqual([]);
});
