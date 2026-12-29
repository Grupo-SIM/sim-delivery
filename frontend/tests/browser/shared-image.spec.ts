import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Company, companies, dist, expect, openStorefront, test } from "./support/storefront";

/**
 * One build without a company serves two domains, like the published web image. Each scenario runs with the empty
 * /config.js of the shared deployment and with the company written in it.
 */
const other = (company: Company) => companies.find(each => each !== company)!;

for (const company of companies)
	for (const withSlug of [false, true])
		test.describe(`${company.name}, ${withSlug ? "slug in config.js" : "empty config.js"}`, () => {
			test("customer pages load the data of the company", async ({ page }) => {
				const store = await openStorefront(page, company, { withSlug });

				await store.goto("/");
				await expect(page.getByText(company.product).first()).toBeVisible();
				await store.goto("/centro");
				await expect(page.getByText(company.product).first()).toBeVisible();
				await store.goto("/profile");
				await expect(page.getByText(company.address)).toBeVisible();
				await store.goto("/preferences");
				await expect(page.getByRole("checkbox").first()).toBeVisible();
				await store.goto("/orders");
				await expect(page.locator('a[href="/orders/order"]')).toContainText(company.unit);

				await expect(page.locator("body")).not.toContainText(other(company).name);
				expect(store.unexpected).toEqual([]);
			});

			test("checkout shows the address and lets the customer order", async ({ page }) => {
				const store = await openStorefront(page, company, { withSlug });
				await page.addInitScript(
					({ slug, title }) => {
						const item = {
							id: "item",
							imageUrl: "",
							lineKey: "item",
							note: "",
							options: [],
							priceCents: 2000,
							productFees: [],
							productId: "product",
							quantity: 1,
							title,
						};
						const state = {
							checkoutIdempotencyKey: null,
							checkoutTracked: false,
							items: [item],
							unitId: `unit-${slug}`,
						};
						localStorage.setItem("cart", JSON.stringify({ state, version: 0 }));
					},
					{ slug: company.slug, title: company.product },
				);

				await store.goto("/centro/checkout");
				await expect(page.getByText(company.address)).toBeVisible();
				const order = page.getByRole("button", { name: "Fazer pedido" });
				await expect(order).toBeEnabled();
				// By keyboard: a click waits for animation frames, which headless Chromium may stop producing on a still page.
				await order.press("Enter");
				await expect(order).toBeHidden();

				expect(store.calls).not.toContainEqual({ method: "POST", path: "/orders/" });
				expect(store.unexpected).toEqual([]);
			});

			test("the first paint already has the brand", async ({ page }) => {
				const store = await openStorefront(page, company, { latencyMs: 400, withSlug });
				await page.addInitScript(() => {
					const seen: string[] = [];
					Object.assign(window, { paintedTexts: seen });
					new MutationObserver(() => {
						const text = document.getElementById("root")?.innerText.trim();
						if (text && seen.at(-1) !== text) seen.push(text);
					}).observe(document, { characterData: true, childList: true, subtree: true });
				});

				await store.goto("/");
				await expect(page.getByText(company.product).first()).toBeVisible();
				await expect(page).toHaveTitle(company.name);

				const painted = await page.evaluate(
					() => (window as unknown as { paintedTexts: string[] }).paintedTexts,
				);
				expect(painted.length).toBeGreaterThan(0);
				expect(painted.filter(text => /\bdelivery\b/i.test(text))).toEqual([]);

				const identity = await page.evaluate(() => {
					const href = (rel: string) => document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`)?.href;
					const style = getComputedStyle(document.documentElement);
					return {
						font: getComputedStyle(document.body).fontFamily,
						homeIcon: href("apple-touch-icon"),
						icon: href("icon"),
						primary: style.getPropertyValue("--primary").trim().toLowerCase(),
					};
				});
				expect(identity).toEqual({
					font: expect.stringContaining(company.font),
					homeIcon: `https://cdn.${company.domain}/logo.svg`,
					icon: `https://cdn.${company.domain}/logo.svg`,
					primary: company.color,
				});
			});
		});

const [company] = companies as [Company];

test("the store recovers when the first branding answers fail", async ({ page }) => {
	const store = await openStorefront(page, company, {
		// The early request of the page and the first one of the app.
		fault: ({ path }, attempt) => (path === "/branding/" && attempt <= 2 ? 503 : undefined),
	});
	await store.goto("/profile");
	await expect(page.getByText(company.address)).toBeVisible();
	await expect(page).toHaveTitle(company.name);
	expect(store.unexpected).toEqual([]);
});

test("the page still opens while the API is offline", async ({ page }) => {
	const store = await openStorefront(page, company, { fault: () => "offline" });
	await store.goto("/");
	await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 15_000 });
});

test("every local file of the page exists in the build", () => {
	const html = readFileSync(join(dist, "index.html"), "utf8");
	const files = [...html.matchAll(/(?:href|src)="(\/[^"/][^"]*)"/g)].map(match => match[1]!.split("?")[0]!);
	expect(files).toContain("/config.js");
	expect(files.filter(file => !existsSync(join(dist, file)))).toEqual([]);
});
