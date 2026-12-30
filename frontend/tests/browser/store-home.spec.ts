import branding from "./support/api/domains/branding";
import storefront from "./support/api/domains/public";
import trackedLinks from "./support/api/domains/tracked-links";
import units from "./support/api/domains/units";
import { expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";

covers({ screens: ["/", "/utm/$"] });

test("a company with several units lets the customer choose one", async ({ page }) => {
	const app = await openApp(page, { units: ["centro", "praia"] });
	app.api.state(units).units[1]!.isOpenNow = false;
	await app.goto("/");
	await expect(page.getByRole("heading", { name: "Escolha sua unidade" })).toBeVisible();
	const choices = page.locator("#unidades + section");
	await expect(choices.getByRole("link", { name: /Aurora Centro/ })).toContainText("Aberto");
	const praia = choices.getByRole("link", { name: /Praia/ });
	await expect(praia).toContainText("Fechado");

	await praia.click();
	await expect(page).toHaveURL(`${app.origin}/praia`);
	await expect(page.getByRole("heading", { level: 1, name: /Praia/ })).toBeVisible();
});

test("a unit that stopped working is not offered", async ({ page }) => {
	const app = await openApp(page, { units: ["centro", "praia", "norte"] });
	app.api.state(units).units[1]!.active = false;
	await app.goto("/");
	await expect(page.locator("#unidades + section").getByRole("link")).toHaveCount(2);
	await expect(page.getByText(/Praia/)).toBeHidden();
});

test("a company with one unit opens its menu at once", async ({ page }) => {
	const app = await openApp(page);
	await app.goto("/");
	await expect(page.getByRole("heading", { level: 1, name: app.company.unit })).toBeVisible();
	await expect(page.getByRole("button", { name: /Bolo de rolo/ })).toBeVisible();
	await expect(page.getByRole("heading", { name: "Escolha sua unidade" })).toBeHidden();
	await expect(page).toHaveURL(`${app.origin}/`);
});

test("without units the page says so", async ({ page }) => {
	const app = await openApp(page, { units: [] });
	await app.goto("/");
	await expect(page.getByText("Nenhuma unidade disponível ainda.")).toBeVisible();
});

test("units being loaded, then refused by the API", async ({ page }) => {
	const app = await openApp(page, { units: ["centro", "praia"] });
	const release = app.api.hold("GET /public/units");
	const recover = app.api.fail("GET /public/units", 500);
	await app.goto("/");
	await expect(page.locator(".animate-pulse").first()).toBeVisible();
	await expect(page.getByText("Não foi possível carregar as unidades.")).toBeHidden();
	release();
	await expect(page.getByText("Não foi possível carregar as unidades.")).toBeVisible({ timeout: 15_000 });
	recover();
	await page.reload();
	await expect(page.locator("#unidades + section").getByRole("link")).toHaveCount(2);
});

test("a visitor can sign in and a customer sees the account menu", async ({ page }) => {
	const app = await openApp(page);
	await app.goto("/");
	await page.locator("header button[aria-haspopup=menu]").click();
	const menu = page.getByRole("menu");
	await expect(menu).toContainText("Maria Silva");
	await expect(menu.getByRole("menuitem")).toHaveText([
		"Meu perfil",
		"Preferências da conta",
		"Meus pedidos",
		"Sair",
	]);
	await menu.getByRole("menuitem", { name: "Sair" }).click();
	const signIn = page.locator("header").getByRole("link", { name: "Entrar" });
	await expect(signIn).toBeVisible();
	await signIn.click();
	await expect(page).toHaveURL(/\/identify/);
});

test.describe("tracked links", () => {
	const link = { campaign: "verao", content: null, medium: "social", source: "instagram" };

	test("a link opens its unit with its own origin and keeps the other parameters", async ({ page }) => {
		const app = await openApp(page, { units: ["centro", "praia"] });
		app.api.state(trackedLinks).links["influencers/ana"] = { ...link, unitSlug: "praia", url: null };
		await app.goto("/utm/influencers/ana?fbclid=abc&utm_source=forjado");
		await expect(page.getByRole("heading", { level: 1, name: /Praia/ })).toBeVisible();
		const { pathname, searchParams } = new URL(page.url());
		expect(pathname).toBe("/praia");
		expect(Object.fromEntries(searchParams)).toMatchObject({
			fbclid: "abc",
			utm_campaign: "verao",
			utm_medium: "social",
			utm_source: "instagram",
		});
	});

	test("a link can open a product", async ({ page }) => {
		const app = await openApp(page, { units: ["centro", "praia"] });
		app.api.state(trackedLinks).links.promo = { ...link, unitSlug: null, url: "/centro?product=item" };
		await app.goto("/utm/promo");
		await expect(page.getByRole("dialog", { name: app.company.product })).toBeVisible();
	});

	test("an unknown link, or one that cannot be looked up, goes home", async ({ page }) => {
		const app = await openApp(page, { units: ["centro", "praia"] });
		await app.goto("/utm/nada?gclid=1");
		await expect(page.getByRole("heading", { name: "Escolha sua unidade" })).toBeVisible();
		expect(new URL(page.url()).pathname).toBe("/");
		app.api.fail("GET /marketing/utm-links/resolve", 500);
		await app.goto("/utm/nada");
		await expect(page.getByRole("heading", { name: "Escolha sua unidade" })).toBeVisible({ timeout: 15_000 });
	});
});

test("the banner of a unit leads to a product inside the store", async ({ page }) => {
	const app = await openApp(page);
	const [unit] = app.api.state(units).units;
	unit!.bannerUrls = [`https://cdn.${app.company.domain}/a.svg`, `https://cdn.${app.company.domain}/b.svg`];
	unit!.bannerLinks = ["/centro?product=item", ""];
	app.api.state(storefront).unitChanges.centro = { promotionalImages: [] };
	await app.goto("/");
	const banners = page.getByRole("region", { name: "Banners da unidade" });
	await banners.getByRole("button", { name: "Exibir banner 2" }).click();
	await expect(banners.getByRole("button", { name: "Exibir banner 2" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await banners.getByRole("button", { name: "Exibir banner 1" }).click();
	await banners
		.getByRole("button", { name: /banner 1$/ })
		.first()
		.click();
	await expect(page.getByRole("dialog", { name: app.company.product })).toBeVisible();
});

test("the banners follow the finger sideways only", async ({ page }) => {
	const app = await openApp(page);
	const [unit] = app.api.state(units).units;
	unit!.bannerUrls = ["a", "b", "c"].map(name => `https://cdn.${app.company.domain}/${name}.svg`);
	unit!.bannerLinks = ["", "", ""];
	const touch = await page.context().newCDPSession(page);
	await touch.send("Emulation.setTouchEmulationEnabled", { enabled: true });
	await app.goto("/");
	const banners = page.getByRole("region", { name: "Banners da unidade" });
	const shown = (number: number) =>
		expect(banners.getByRole("button", { name: `Exibir banner ${number}` })).toHaveAttribute(
			"aria-pressed",
			"true",
			{ timeout: 1500 },
		);
	await expect(banners).toBeVisible();
	const box = (await banners.boundingBox())!;
	const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
	async function drag(x: number, y: number) {
		await touch.send("Input.dispatchTouchEvent", { touchPoints: [start], type: "touchStart" });
		await touch.send("Input.dispatchTouchEvent", {
			touchPoints: [{ x: start.x + x, y: start.y + y }],
			type: "touchMove",
		});
		await touch.send("Input.dispatchTouchEvent", { touchPoints: [], type: "touchEnd" });
	}

	await shown(1);
	// Backwards: by itself the carousel only goes forward.
	await drag(100, 0);
	await shown(3);
	await drag(20, 0);
	await drag(60, 90);
	await shown(3);
	await drag(100, 0);
	await shown(2);
});

test("the storefront footer shows the custom text of the company", async ({ page }) => {
	const app = await openApp(page);
	app.api.state(branding).branding.footerText = "Feito com carinho";
	await app.goto("/");
	const footer = page.locator("footer");
	await expect(footer.getByText("Feito com carinho")).toBeVisible();
});
