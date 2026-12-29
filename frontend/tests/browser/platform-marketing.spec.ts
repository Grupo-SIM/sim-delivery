import type { Page } from "@playwright/test";
import marketing, { makeUtmLink } from "./support/api/domains/marketing";
import { expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import {
	choose,
	closesEveryWay,
	confirmTwice,
	loadsAndFails,
	press,
	silencePanelHome,
	staysDisabled,
	toast,
} from "./support/management";

covers({ modals: ["UtmLinkModal"], screens: ["/admin/platform/marketing"] });

const path = "/admin/platform/marketing";
const link = (page: Page, name: string) => page.getByRole("listitem").filter({ hasText: `/utm/${name}` });
const editor = (page: Page, title = "Novo link UTM") =>
	page.getByRole("dialog", { exact: true, name: title });

test("each link shows its parameters and where it lands", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	app.api.state(marketing).links = [
		makeUtmLink(),
		makeUtmLink({
			destinations: [
				{ companyId: "padaria-aurora", unitSlug: "centro", url: null },
				{ companyId: "sucos-brisa", unitSlug: null, url: "https://brisa.test/promo" },
			],
			id: "other",
			path: "natal",
		}),
	];
	await app.goto(path);
	await expect(link(page, "influencers/fulano")).toContainText("ig · social · verao");
	await expect(link(page, "influencers/fulano")).toContainText("Página inicial");
	await expect(link(page, "natal")).toContainText(
		"Padaria Aurora: /centro · Sucos Brisa: https://brisa.test/promo",
	);
});

test("without links the screen says so", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	app.api.state(marketing).links = [];
	await app.goto(path);
	await expect(page.getByText("Nenhum link UTM criado ainda.")).toBeVisible();
});

test("shows the loading state and the failure of the API", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	await loadsAndFails(app, {
		error: "Não foi possível carregar os links UTM.",
		key: "GET /marketing/utm-links",
		path,
	});
});

test("a link needs a path and a parameter, and explains why it was refused", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	await app.goto(path);
	const open = page.getByRole("button", { name: "Novo link" });
	await closesEveryWay(page, { cancel: "Descartar", open, title: "Novo link UTM" });

	await open.press("Enter");
	const save = editor(page).getByRole("button", { name: "Salvar" });
	await editor(page).getByLabel("Caminho").fill("influencers/fulano");
	await staysDisabled(save);
	await editor(page).getByLabel("utm_source").fill("tiktok");
	await press(save);
	await toast(page, "Já existe um link com esse caminho.");
	await editor(page).getByLabel("Caminho").fill("com espaço");
	await press(save);
	await toast(page, "Caminho inválido ou nenhum parâmetro UTM informado.");
	await expect(editor(page).getByLabel("utm_source")).toHaveValue("tiktok");
	await editor(page).getByLabel("Caminho").fill("natal");
	app.api.fail("POST /marketing/utm-links", 500, { times: 1 });
	await press(save);
	await toast(page, "Não foi possível concluir a ação.");
	await press(save);
	await toast(page, "Link salvo.");
	await expect(editor(page)).toBeHidden();
	await expect(link(page, "natal")).toContainText("tiktok");
});

test("each company gets its own destination", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin", units: ["centro", "praia"] });
	await app.goto(path);
	await link(page, "influencers/fulano").getByRole("button", { name: "Editar link" }).press("Enter");
	const modal = editor(page, "Editar link UTM");
	await modal.getByRole("button", { name: /Destino por empresa/ }).press("Enter");
	const destinations = modal.getByRole("button", { exact: true, name: "Destino" });
	await choose(destinations.nth(0), "Unidade (cardápio)");
	await choose(modal.getByRole("button", { exact: true, name: "Unidade" }), "Padaria Aurora Praia");
	await choose(destinations.nth(1), "URL personalizada");
	await modal.getByLabel("URL", { exact: true }).fill("https://brisa.test/promo");
	await expect(modal.getByText("2 empresas com destino")).toBeVisible();
	await press(modal.getByRole("button", { name: "Salvar" }));
	await expect(link(page, "influencers/fulano")).toContainText(
		"Padaria Aurora: /praia · Sucos Brisa: https://brisa.test/promo",
	);
	expect(app.api.state(marketing).links[0]!.destinations).toEqual([
		{ companyId: "padaria-aurora", unitSlug: "praia", url: null },
		{ companyId: "sucos-brisa", unitSlug: null, url: "https://brisa.test/promo" },
	]);
});

test("a link is copied, and deleted after confirming", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: app.origin });
	await app.goto(path);
	const target = link(page, "influencers/fulano");
	await target.getByRole("button", { name: "Copiar link" }).press("Enter");
	await toast(page, "Link copiado.");
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
		`${app.origin}/utm/influencers/fulano`,
	);
	const recover = app.api.fail("DELETE /marketing/utm-links/{id}", 500);
	await confirmTwice(target, "Excluir link", "Confirmar");
	await expect(page.locator(".Toastify").getByText("Não foi possível concluir a ação.")).toBeVisible({
		timeout: 15_000,
	});
	await expect(target).toBeVisible();
	recover();
	await confirmTwice(target, "Excluir link", "Confirmar");
	await toast(page, "Link excluído.");
	await expect(page.getByText("Nenhum link UTM criado ainda.")).toBeVisible();
});

test("an owner is sent back to the panel", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	silencePanelHome(app);
	await app.goto(path);
	await expect(page).toHaveURL(/\/admin\/?$/);
	expect(app.api.callsTo("GET /marketing/utm-links")).toHaveLength(0);
});
