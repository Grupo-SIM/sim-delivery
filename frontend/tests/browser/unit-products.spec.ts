import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import publicMenu, { makeMenuItem } from "./support/api/domains/public";
import unitProducts from "./support/api/domains/unit-products";
import { type App, expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import { choose, closesEveryWay, dialog, dismissAlert, stubOrders, typeNumber } from "./support/panel";

covers({
	modals: ["MenuPdfModal", "MenuQrCodeModal", "UnitProductEditModal"],
	screens: ["/admin/units/$unitId/products"],
});

const open = (app: App, slug = "centro") => app.goto(`/admin/units/${app.unitId(slug)}/products`);
const rowOf = (page: Page, title: string) => page.getByRole("row", { name: new RegExp(title) });
const menuOf = (app: App) => app.api.state(unitProducts);

test("lists the menu of the unit with what it changes", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const [cake, coffee] = menuOf(app).unitProducts;
	Object.assign(cake!, { priceCentsOverride: 2500, promotionalPriceCents: 1990 });
	Object.assign(coffee!, { available: false, categoriesOverridden: true, categoryIds: ["doces"] });
	await open(app);
	await expect(page.getByText("Cardápio de Aurora Centro.")).toBeVisible();
	await expect(rowOf(page, "Bolo de rolo")).toContainText("R$ 19,90");
	await expect(rowOf(page, "Bolo de rolo")).toContainText("Promoção");
	await expect(rowOf(page, "Café coado")).toContainText("Doces");
	await expect(rowOf(page, "Café coado")).toContainText("(substituído)");
	await expect(rowOf(page, "Café coado")).toContainText("Indisponível");
	await page.getByRole("link", { name: /Voltar para unidades/ }).isVisible();
});

test("shows the loading, empty and failed states", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	menuOf(app).unitProducts = [];
	const release = app.api.hold("GET /units/{unitId}/products");
	await open(app);
	await expect(page.getByRole("heading", { name: "Cardápio da unidade" })).toBeVisible();
	const empty = page.getByText("Nenhum produto no cardápio desta unidade ainda.");
	await expect(empty).toBeHidden();
	release();
	await expect(empty).toBeVisible();
	await expect(page.getByRole("button", { exact: true, name: "Disponibilizar" })).toBeDisabled();
	app.api.fail("GET /units/{unitId}/products", 500);
	await page.reload();
	await expect(page.getByText("Não foi possível carregar o cardápio da unidade.")).toBeVisible({
		timeout: 15_000,
	});
});

test("adds a product with its own price, stock and categories", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	menuOf(app).unitProducts = menuOf(app).unitProducts.filter(row => row.productId === "bolo");
	await open(app);
	const form = page.locator("form");
	const submit = form.getByRole("button", { name: "Adicionar ao cardápio" });
	await expect(submit).toBeDisabled();
	await form.getByRole("button", { name: "Produto" }).click();
	// What is already on the menu is not offered again.
	await expect(page.getByRole("option", { name: "Bolo de rolo" })).toBeHidden();
	await page.getByRole("option", { name: "Café coado" }).click();
	await form.getByLabel("Substituir categorias deste produto").check();
	await form.getByLabel("Doces").check();
	await form.getByLabel("Substituir preço").check();
	await typeNumber(form.getByLabel("Preço", { exact: true }), "650");
	await form.getByRole("checkbox", { name: "Estoque" }).check();
	await typeNumber(form.getByRole("textbox", { name: "Estoque" }), "12");
	const recover = app.api.fail("POST /units/{unitId}/products", 500);
	await submit.click();
	await expect(form.getByText("Não foi possível associar o produto.")).toBeVisible();
	await expect(form.getByLabel("Preço", { exact: true })).toHaveValue("R$ 6,50");
	recover();
	await submit.click();
	await expect(rowOf(page, "Café coado")).toContainText("R$ 6,50");
	await expect(submit).toBeDisabled();
	expect(app.api.callsTo("POST /units/{unitId}/products").at(-1)?.body).toEqual({
		available: true,
		categoryIds: ["doces"],
		priceCentsOverride: 650,
		productId: "cafe",
		stock: 12,
		tagIds: null,
	});
});

test("without stock left, the product is added as unavailable", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	menuOf(app).unitProducts = [];
	await open(app);
	const form = page.locator("form");
	await choose(form.getByRole("button", { name: "Produto" }), "Café coado");
	await form.getByRole("checkbox", { name: "Estoque" }).check();
	await form.getByRole("button", { name: "Adicionar ao cardápio" }).click();
	await expect(rowOf(page, "Café coado")).toContainText("Indisponível");
});

test("changes the availability of one, of a category and of everything", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const states = () => menuOf(app).unitProducts.map(row => row.available);
	await open(app);
	await rowOf(page, "Café coado").getByRole("button", { name: "Indisponibilizar" }).click();
	await expect(page.getByText("Café coado está indisponível.")).toBeVisible();
	await expect(rowOf(page, "Café coado").getByRole("button", { name: "Disponibilizar" })).toBeVisible();
	expect(states()).toEqual([true, false]);

	const bulk = page.locator("section").filter({ hasText: "Disponibilidade rápida" });
	await choose(bulk.getByRole("button", { name: "Unidade ou categoria" }), "Doces");
	await bulk.getByRole("button", { name: "Indisponibilizar" }).click();
	await expect(page.getByText("1 produto indisponibilizado.")).toBeVisible();
	expect(states()).toEqual([false, false]);
	await choose(bulk.getByRole("button", { name: "Unidade ou categoria" }), "Todos os produtos da unidade");
	await bulk.getByRole("button", { exact: true, name: "Disponibilizar" }).click();
	await expect(page.getByText("2 produtos disponibilizados.")).toBeVisible();
	expect(states()).toEqual([true, true]);

	app.api.fail("PATCH /units/{unitId}/products/availability", 500);
	await bulk.getByRole("button", { name: "Indisponibilizar" }).click();
	await dismissAlert(page, "Não foi possível alterar a disponibilidade dos produtos.");
	app.api.fail("PATCH /units/{unitId}/products/{unitProductId}", 500);
	await rowOf(page, "Café coado").getByRole("button", { name: "Indisponibilizar" }).click();
	await dismissAlert(page, "Não foi possível alterar a disponibilidade do produto.");
	expect(states()).toEqual([true, true]);
});

test("removes only after confirming, and says when it could not", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const recover = app.api.fail("DELETE /units/{unitId}/products/{unitProductId}", 500);
	await open(app);
	const row = rowOf(page, "Café coado");
	const remove = () => row.getByRole("button", { name: "Remover" }).click();
	const confirm = () => row.getByRole("button", { name: /Confirmar|Remover/ }).click();
	await remove();
	await expect(page.getByText("Remover Café coado do cardápio desta unidade?").first()).toBeVisible();
	expect(app.api.callsTo("DELETE /units/{unitId}/products/{unitProductId}")).toEqual([]);
	await confirm();
	await dismissAlert(page, "Não foi possível remover a associação.");
	recover();
	await remove();
	await confirm();
	await expect(row).toBeHidden();
	await expect(page.getByText("Produto removido do cardápio.")).toBeVisible();
});

const EDIT = "Editar produto no cardápio";

test("edits price, promotion, options and extras in the modal", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await open(app);
	const edit = () => rowOf(page, "Bolo de rolo").getByRole("button", { name: "Editar" }).click();
	await closesEveryWay(page, EDIT, edit, ["Cancelar", "Fechar"]);
	await edit();
	const modal = dialog(page, EDIT);
	await modal.getByLabel("Substituir preço").check();
	await typeNumber(modal.getByLabel("Preço", { exact: true }), "2800");
	await typeNumber(modal.getByLabel("Preço promocional nesta unidade"), "2290");
	await modal.getByLabel("Substituir etiquetas deste produto").check();
	await modal.getByLabel("Novidade").check();
	await modal.getByLabel("Desabilitar: Goiabada").check();
	await typeNumber(modal.getByLabel("Valor: Chocolate"), "450");
	await modal.getByRole("button", { name: "Adicionar opção" }).click();
	await modal.getByPlaceholder("Ex: Borda de cheddar").fill("Nozes");
	await modal.getByPlaceholder("Ex: Cremosa e gratinada").fill("Picadas");
	await modal.getByLabel("Valor", { exact: true }).fill("2,50");
	const recover = app.api.fail("PATCH /units/{unitId}/products/{unitProductId}", 500);
	await modal.getByRole("button", { name: "Salvar" }).click();
	await expect(modal.getByText("Não foi possível salvar a associação.")).toBeVisible();
	await expect(modal.getByPlaceholder("Ex: Borda de cheddar")).toHaveValue("Nozes");
	recover();
	await modal.getByRole("button", { name: "Salvar" }).click();
	await expect(modal).toBeHidden();
	await expect(rowOf(page, "Bolo de rolo")).toContainText("R$ 22,90");
	await expect(rowOf(page, "Bolo de rolo")).toContainText("Novidade");
	expect(menuOf(app).unitProducts[0]).toMatchObject({
		additionalOptions: [
			{ description: "Picadas", groupId: "cobertura", name: "Nozes", priceDeltaCents: 250 },
		],
		priceCentsOverride: 2800,
		promotionalPriceCents: 2290,
		tagIds: ["novidade"],
	});
	expect(
		menuOf(app).unitProducts[0]?.optionOverrides.map(each => [
			each.optionId,
			each.available,
			each.priceDeltaCents,
		]),
	).toEqual([
		["goiabada", false, null],
		["chocolate", null, 450],
	]);

	// Saved again as it is: the extras are kept, and an empty promotion ends it.
	await edit();
	await expect(modal.getByPlaceholder("Ex: Borda de cheddar")).toHaveValue("Nozes");
	await typeNumber(modal.getByLabel("Preço promocional nesta unidade"), "");
	await modal.getByRole("button", { name: "Salvar" }).click();
	await expect(modal).toBeHidden();
	await expect(rowOf(page, "Bolo de rolo")).toContainText("R$ 28,00");
	expect(menuOf(app).unitProducts[0]?.additionalOptions).toHaveLength(1);
	expect(
		app.api.callsTo("PATCH /units/{unitId}/products/{unitProductId}").at(-1)?.body.additionalOptions,
	).toMatchObject([{ id: menuOf(app).unitProducts[0]!.additionalOptions[0]!.id, name: "Nozes" }]);
});

test("an option without its own price shows the one of the product", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await open(app);
	await rowOf(page, "Bolo de rolo").getByRole("button", { name: "Editar" }).click();
	const price = dialog(page, EDIT).getByLabel("Valor: Chocolate");
	await expect(price).toHaveValue("");
	await expect(price).toHaveAttribute("placeholder", "R$ 3,00");
});

test("downloads the QR code of the menu, with and without fees", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await open(app);
	const show = () => page.getByRole("button", { exact: true, name: "QR code" }).click();
	await closesEveryWay(page, "QR code do cardápio", show, ["Fechar"]);
	await show();
	const modal = dialog(page, "QR code do cardápio");
	await expect(modal.getByRole("img", { name: "QR code do cardápio de Aurora Centro" })).toBeVisible();
	await expect(modal.getByRole("link")).toHaveAttribute("href", /\/centro\?menuOnly=true&taxes=false$/);
	await modal.getByLabel("Incluir taxas nos preços").check();
	await expect(modal.getByRole("link")).toHaveAttribute("href", /\/centro\?menuOnly=true&taxes=true$/);
	const waiting = page.waitForEvent("download");
	await modal.getByRole("button", { name: "Baixar QR code" }).click();
	const download = await waiting;
	expect(download.suggestedFilename()).toBe("cardapio-centro-com-taxas.png");
	expect((await readFile(await download.path())).subarray(1, 4).toString()).toBe("PNG");
	await expect(page.getByText("QR code baixado.")).toBeVisible();
});

test("downloads the menu as PDF, and says when there is nothing or it failed", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const recover = app.api.fail("GET /public/units/{unitSlug}/menu", 500);
	await open(app);
	const show = () => page.getByRole("button", { name: "Baixar PDF" }).click();
	await closesEveryWay(page, "Baixar cardápio em PDF", show, ["Fechar"]);
	await show();
	const modal = dialog(page, "Baixar cardápio em PDF");
	const download = modal.getByRole("button", { name: "Baixar PDF" });
	await download.click();
	await expect(page.getByText("Não foi possível gerar o PDF do cardápio.")).toBeVisible({ timeout: 15_000 });
	recover();
	app.api.state(publicMenu).menu = [];
	await download.click();
	await expect(page.getByText("Nenhum produto disponível para exportar.")).toBeVisible();
	app.api.state(publicMenu).menu = [
		{ categoryId: "doces", categoryName: "Doces", items: [makeMenuItem({ title: "Bolo de rolo" })] },
	];
	const waiting = page.waitForEvent("download");
	await download.click();
	const file = await waiting;
	expect(file.suggestedFilename()).toBe("cardapio-centro-sem-taxas.pdf");
	expect((await readFile(await file.path())).subarray(0, 5).toString()).toBe("%PDF-");
	await expect(page.getByText("PDF do cardápio baixado.")).toBeVisible();
});

test("the manager works on the menu of an assigned unit", async ({ page }) => {
	const app = await openApp(page, {
		assignedUnits: ["praia"],
		role: "manager",
		units: ["centro", "praia"],
	});
	await open(app, "praia");
	await expect(page.getByText("Cardápio de Padaria Aurora Praia.")).toBeVisible();
	await expect(rowOf(page, "Café coado").getByRole("button", { name: "Editar" })).toBeVisible();
});

for (const role of ["attendant", "kitchen"] as const)
	test(`${role} is sent to the orders`, async ({ page }) => {
		const app = await openApp(page, { role });
		stubOrders(app);
		await open(app);
		await expect(page).toHaveURL(/\/admin\/orders/);
	});
