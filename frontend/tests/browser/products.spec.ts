import type { Page } from "@playwright/test";
import branding from "./support/api/domains/branding";
import inventory from "./support/api/domains/inventory";
import products from "./support/api/domains/products";
import unitProducts from "./support/api/domains/unit-products";
import { expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import {
	choose,
	closesEveryWay,
	dialog,
	dismissAlert,
	selectUnit,
	stubOrders,
	typeNumber,
} from "./support/panel";

covers({
	modals: [
		"CreateProductCategoriesModal",
		"CreateProductTagsModal",
		"CreateProductUnitsModal",
		"ProductEditModal",
		"ProductRecipeModal",
		"ProductTaxonomyModal",
		"ProductUnitsModal",
	],
	screens: ["/admin/products"],
});

const PATH = "/admin/products";
const rowOf = (page: Page, title: string | RegExp) => page.getByRole("row", { name: new RegExp(title) });
const action = (page: Page, title: string, name: string) =>
	rowOf(page, title).getByRole("button", { exact: true, name });

test("lists the catalog and searches by name", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(PATH);
	await expect(rowOf(page, "Bolo de rolo")).toContainText("R$ 20,00");
	await expect(rowOf(page, "Bolo de rolo")).toContainText("Doces");
	await expect(rowOf(page, "Café coado")).toContainText("Vegano");
	await expect(page.getByRole("columnheader", { name: "Cashback" })).toBeHidden();
	await page.getByLabel("Buscar produtos").fill("CAFÉ");
	await expect(rowOf(page, "Bolo de rolo")).toBeHidden();
	await expect(rowOf(page, "Café coado")).toBeVisible();
});

test("shows the loading, empty and failed states", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.state(products).products = [];
	const release = app.api.hold("GET /products");
	await app.goto(PATH);
	await expect(page.getByRole("heading", { exact: true, name: "Produtos" })).toBeVisible();
	await expect(page.getByText("Nenhum produto ainda.")).toBeHidden();
	release();
	await expect(page.getByText("Nenhum produto ainda.")).toBeVisible();
	app.api.fail("GET /products", 500);
	await page.reload();
	await expect(page.getByText("Não foi possível carregar os produtos.")).toBeVisible({ timeout: 15_000 });
});

test("creates a product with everything chosen in the modals", async ({ page }) => {
	const app = await openApp(page, { role: "owner", units: ["centro", "praia"] });
	app.api.state(branding).branding.loyaltyEnabled = true;
	await app.goto(PATH);
	const submit = page.getByRole("button", { name: "Adicionar produto" });
	await expect(submit).toBeDisabled();
	const form = page.locator("form");
	await form.getByLabel("Título").fill("Torta de limão");
	await typeNumber(form.getByLabel("Preço base"), "1890");
	await form.getByLabel("Substituir cashback da unidade").check();
	await typeNumber(form.getByLabel("Cashback", { exact: true }), "750");
	await form.getByLabel("Descrição").fill("Azedinha");

	const openCategories = () => form.getByRole("button", { name: "Selecionar..." }).first().click();
	await closesEveryWay(page, "Selecionar categorias", openCategories, ["Cancelar", "Fechar"]);
	await openCategories();
	await dialog(page, "Selecionar categorias").getByLabel("Doces").check();
	await dialog(page, "Selecionar categorias").getByRole("button", { name: "Salvar" }).click();
	await expect(form.getByRole("button", { exact: true, name: "Doces" })).toBeVisible();

	const openTags = () => form.getByRole("button", { name: "Selecionar..." }).click();
	await closesEveryWay(page, "Selecionar etiquetas", openTags, ["Cancelar", "Fechar"]);
	await openTags();
	await dialog(page, "Selecionar etiquetas").getByLabel("Novidade").check();
	await dialog(page, "Selecionar etiquetas").getByRole("button", { name: "Salvar" }).click();
	await expect(form.getByRole("button", { exact: true, name: "Novidade" })).toBeVisible();

	const openUnits = () => form.getByRole("button", { exact: true, name: "Todas" }).click();
	await closesEveryWay(page, "Selecionar lojas", openUnits, ["Cancelar", "Fechar"]);
	await openUnits();
	await dialog(page, "Selecionar lojas").getByLabel("Aurora Centro").uncheck();
	await dialog(page, "Selecionar lojas").getByRole("button", { name: "Salvar" }).click();
	await expect(form.getByRole("button", { name: "Padaria Aurora Praia" })).toBeVisible();

	await submit.click();
	await expect(rowOf(page, "Torta de limão")).toContainText("R$ 18,90");
	await expect(rowOf(page, "Torta de limão")).toContainText("7.5%");
	await expect(form.getByLabel("Título")).toHaveValue("");
	expect(app.api.callsTo("POST /products")[0]?.body).toEqual({
		basePriceCents: 1890,
		cashbackPercentOverride: 7.5,
		categoryIds: ["doces"],
		description: "Azedinha",
		imageUrl: "",
		tagIds: ["novidade"],
		title: "Torta de limão",
		unitIds: [app.unitId("praia")],
	});
});

test("keeps what was typed when the product exists or the server fails", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const recover = app.api.fail("POST /products", 500);
	await app.goto(PATH);
	const title = page.locator("form").getByLabel("Título");
	await title.fill("Café coado");
	await page.getByRole("button", { name: "Adicionar produto" }).click();
	await expect(page.getByText("Não foi possível criar o produto.")).toBeVisible();
	recover();
	await page.getByRole("button", { name: "Adicionar produto" }).click();
	await expect(page.getByText("Produto já existente")).toBeVisible();
	await expect(title).toHaveValue("Café coado");
});

test("edits a product in the modal, which closes in every way", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(PATH);
	const open = () => action(page, "Café coado", "Editar").click();
	await closesEveryWay(page, "Editar produto", open, ["Cancelar", "Fechar"]);
	await open();
	const modal = dialog(page, "Editar produto");
	const save = modal.getByRole("button", { exact: true, name: "Salvar" });
	await modal.getByLabel("Título").fill("");
	await expect(save).toBeDisabled();
	await modal.getByLabel("Título").fill("Café especial");
	await typeNumber(modal.getByLabel("Preço base"), "790");
	await modal.getByLabel("Disponível até").fill("11:00");
	await modal.getByLabel("Descrição").fill("Grão da casa");
	const recover = app.api.fail("PATCH /products/{productId}", 500);
	await save.click();
	await expect(modal.getByText("Não foi possível salvar o produto.")).toBeVisible();
	await expect(modal.getByLabel("Título")).toHaveValue("Café especial");
	recover();
	await save.click();
	await expect(modal).toBeHidden();
	await expect(page.getByText("Produto salvo.")).toBeVisible();
	await expect(rowOf(page, "Café especial")).toContainText("R$ 7,90");
	expect(app.api.callsTo("PATCH /products/{productId}").at(-1)?.body).toEqual({
		availableFrom: null,
		availableUntil: "11:00",
		basePriceCents: 790,
		cashbackPercentOverride: null,
		description: "Grão da casa",
		imageUrl: "",
		title: "Café especial",
	});
});

test("pauses in every unit when none is chosen", async ({ page }) => {
	const app = await openApp(page, { role: "owner", units: ["centro", "praia"] });
	const states = () =>
		app.api
			.state(unitProducts)
			.unitProducts.filter(row => row.productId === "bolo")
			.map(row => row.available);
	await app.goto(PATH);
	await action(page, "Bolo de rolo", "Pausar venda").click();
	await expect(page.getByText("Bolo de rolo foi pausado.")).toBeVisible();
	expect(states()).toEqual([false, false]);
});

test("the pause of a chosen unit does not reach the others", async ({ page }) => {
	const app = await openApp(page, { role: "owner", units: ["centro", "praia"] });
	await selectUnit(page, app.unitId("praia"));
	await app.goto(PATH);
	await action(page, "Bolo de rolo", "Pausar venda").click();
	await expect(action(page, "Bolo de rolo", "Retomar venda")).toBeVisible();
	expect(app.api.state(unitProducts).unitProducts.map(row => row.available)).toEqual([
		true,
		true,
		false,
		true,
	]);
	app.api.fail("PATCH /products/{productId}/availability", 500);
	await action(page, "Bolo de rolo", "Retomar venda").click();
	await dismissAlert(page, "Não foi possível atualizar a disponibilidade do produto.");
	await expect(action(page, "Bolo de rolo", "Retomar venda")).toBeVisible();
});

test("deletes only after confirming, and says when it could not", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const recover = app.api.fail("DELETE /products/{productId}", 500);
	await app.goto(PATH);
	const remove = action(page, "Café coado", "Excluir");
	await remove.click();
	expect(app.api.callsTo("DELETE /products/{productId}")).toEqual([]);
	await remove.click();
	await dismissAlert(page, "Não foi possível excluir o produto.");
	recover();
	await remove.click();
	await remove.click();
	await expect(rowOf(page, "Café coado")).toBeHidden();
	await expect(page.getByText("Produto excluído.")).toBeVisible();
});

test("chooses the stores of a product, and the list follows", async ({ page }) => {
	const app = await openApp(page, { role: "owner", units: ["centro", "praia"] });
	await selectUnit(page, app.unitId("centro"));
	await app.goto(PATH);
	const open = () => action(page, "Café coado", "Lojas").click();
	await closesEveryWay(page, "Lojas do produto", open, ["Cancelar", "Fechar"]);
	await open();
	const modal = dialog(page, "Lojas do produto");
	await expect(modal.getByLabel("Aurora Centro")).toBeChecked();
	await modal.getByLabel("Aurora Centro").uncheck();
	const recover = app.api.fail("PUT /products/{productId}/units", 500);
	await modal.getByRole("button", { name: "Salvar" }).click();
	await expect(modal.getByText("Não foi possível salvar as lojas.")).toBeVisible();
	await expect(modal.getByLabel("Aurora Centro")).not.toBeChecked();
	recover();
	await modal.getByRole("button", { name: "Salvar" }).click();
	await expect(modal).toBeHidden();
	expect(app.api.callsTo("PUT /products/{productId}/units").at(-1)?.body).toEqual({
		unitIds: [app.unitId("praia")],
	});
	// It is no longer sold in the unit the panel is showing.
	await expect(rowOf(page, "Café coado")).toBeHidden();
	await expect(rowOf(page, "Bolo de rolo")).toBeVisible();
});

test("writes the recipe, with the extra of an option", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(PATH);
	const title = "Ficha técnica — Bolo de rolo";
	const open = () => action(page, "Bolo de rolo", "Ingredientes").click();
	await closesEveryWay(page, title, open, ["Cancelar", "Fechar"]);
	await open();
	const modal = dialog(page, title);
	const save = modal.getByRole("button", { name: "Salvar ficha técnica" });
	await expect(modal.getByText(/Nenhum insumo configurado/)).toBeVisible();
	await modal.getByRole("button", { name: "Adicionar insumo" }).click();
	await expect(save).toBeDisabled();
	await choose(modal.getByRole("button", { exact: true, name: "Insumo" }), "Farinha");
	await typeNumber(modal.getByLabel("Quantidade"), "250000");
	await expect(modal.getByLabel("Quantidade")).toHaveValue("250,000");

	await modal.getByRole("button", { name: /Variações por opção/ }).click();
	await modal.getByRole("button", { name: "Adicionar variação" }).first().click();
	await expect(save).toBeDisabled();
	await choose(modal.getByRole("button", { exact: true, name: "Insumo" }).nth(1), "Copo");
	await typeNumber(modal.getByLabel("Quantidade").nth(1), "2000");
	await choose(modal.getByRole("button", { name: "Operação" }), "Remover");

	const recover = app.api.fail("PUT /products/{productId}/recipe", 500);
	await save.click();
	await dismissAlert(page, "Não foi possível salvar a ficha técnica.");
	await expect(modal.getByLabel("Quantidade").first()).toHaveValue("250,000");
	recover();
	await save.click();
	await expect(modal).toBeHidden();
	await expect(page.getByText("Ficha técnica atualizada.")).toBeVisible();
	expect(app.api.state(products).recipes.bolo).toEqual({
		ingredients: [{ inventoryItemId: "farinha", quantity: 250 }],
		optionDeltas: [{ ingredients: [{ inventoryItemId: "copo", quantityDelta: -2 }], optionId: "chocolate" }],
	});

	await open();
	await expect(modal.getByRole("button", { exact: true, name: "Insumo" })).toHaveText("Farinha");
	await modal.getByRole("button", { name: "Remover insumo" }).click();
	await modal.getByRole("button", { name: "Cancelar" }).click();
	await open();
	await expect(modal.getByRole("button", { exact: true, name: "Insumo" })).toHaveText("Farinha");
});

test("an item removed from the stock is not offered in the recipe", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.state(inventory).items[0]!.active = false;
	await app.goto(PATH);
	await action(page, "Bolo de rolo", "Ingredientes").click();
	const modal = dialog(page, "Ficha técnica — Bolo de rolo");
	await modal.getByRole("button", { name: "Adicionar insumo" }).click();
	await modal.getByRole("button", { exact: true, name: "Insumo" }).click();
	await expect(page.getByRole("option")).toHaveText(["Farinha"]);
	await page.keyboard.press("Escape");
});

test("chooses and creates categories and tags of a product", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(PATH);
	const title = "Categorias e etiquetas de Café coado";
	const open = () => action(page, "Café coado", "Categorias e etiquetas").click();
	await closesEveryWay(page, title, open, ["Cancelar", "Fechar"]);
	await open();
	const modal = dialog(page, title);
	const categorySection = modal.locator("section").filter({ hasText: "Selecione categorias" });
	const tagSection = modal.locator("section").filter({ hasText: "Selecione etiquetas" });
	await expect(categorySection.getByLabel("Bebidas")).toBeChecked();
	await categorySection.getByLabel("Bebidas").uncheck();
	await expect(categorySection.getByRole("button", { name: "Criar" })).toBeDisabled();
	await categorySection.getByPlaceholder("Ex: Bebidas").fill("Quentes");
	let recover = app.api.fail("POST /categories", 500);
	await categorySection.getByRole("button", { name: "Criar" }).click();
	await expect(modal.getByText("Não foi possível criar a categoria.")).toBeVisible();
	recover();
	await categorySection.getByRole("button", { name: "Criar" }).click();
	await expect(categorySection.getByLabel("Quentes")).toBeChecked();
	await tagSection.getByPlaceholder("Ex: Vegano").fill("Sem açúcar");
	await tagSection.getByPlaceholder("#22c55e").fill("#123456");
	await tagSection.getByRole("button", { name: "Criar" }).click();
	await expect(tagSection.getByLabel("Sem açúcar")).toBeChecked();

	recover = app.api.fail("PATCH /products/{productId}", 500);
	await modal.getByRole("button", { name: "Salvar" }).click();
	await expect(modal.getByText("Não foi possível salvar categorias e etiquetas.")).toBeVisible();
	await expect(categorySection.getByLabel("Quentes")).toBeChecked();
	recover();
	await modal.getByRole("button", { name: "Salvar" }).click();
	await expect(modal).toBeHidden();
	const row = rowOf(page, "Café coado");
	await expect(row).toContainText("Quentes");
	await expect(row).not.toContainText("Bebidas");
	await expect(row).toContainText("Sem açúcar");
	await expect(row).toContainText("Vegano");
	expect(app.api.callsTo("POST /tags")[0]?.body).toEqual({ color: "#123456", name: "Sem açúcar" });
});

test("with a unit chosen, categories change only there and can go back to the product", async ({ page }) => {
	const app = await openApp(page, { role: "manager", units: ["centro", "praia"] });
	await selectUnit(page, app.unitId("centro"));
	await app.goto(PATH);
	const open = () => action(page, "Café coado", "Categorias e etiquetas").click();
	const modal = dialog(page, "Categorias e etiquetas de Café coado");
	await open();
	await expect(modal.getByRole("button", { name: "Voltar ao padrão do produto" })).toBeHidden();
	await modal.getByLabel("Doces").check();
	await modal.getByRole("button", { name: "Salvar" }).click();
	await expect(modal).toBeHidden();
	await expect(rowOf(page, "Café coado")).toContainText("Doces");
	await expect(rowOf(page, "Café coado")).toContainText("Personalizado");
	expect(app.api.callsTo("PATCH /products/{productId}")).toEqual([]);
	expect(app.api.state(products).products.find(each => each.id === "cafe")?.categoryIds).toEqual(["bebidas"]);

	await open();
	await modal.getByRole("button", { name: "Voltar ao padrão do produto" }).click();
	await expect(modal).toBeHidden();
	await expect(rowOf(page, "Café coado")).not.toContainText("Doces");
});

test("a category and tag override in a unit shows the customized badge on each", async ({ page }) => {
	const app = await openApp(page, { role: "owner", units: ["centro", "praia"] });
	const unitId = app.unitId("centro");
	const row = app.api
		.state(unitProducts)
		.unitProducts.find(each => each.productId === "bolo" && each.unitId === unitId)!;
	Object.assign(row, {
		categoriesOverridden: true,
		categoryIds: ["doces"],
		tagIds: ["novidade"],
		tagsOverridden: true,
	});
	await selectUnit(page, unitId);
	await app.goto(PATH);
	await expect(rowOf(page, "Bolo de rolo").getByText("Personalizado")).toHaveCount(2);
});

test("the attendant only pauses, in the assigned unit", async ({ page }) => {
	const app = await openApp(page, {
		assignedUnits: ["praia"],
		role: "attendant",
		units: ["centro", "praia"],
	});
	await app.goto(PATH);
	await action(page, "Café coado", "Pausar venda").click();
	await expect(action(page, "Café coado", "Retomar venda")).toBeVisible();
	expect(app.api.callsTo("PATCH /products/{productId}/availability")[0]?.body).toEqual({
		available: false,
		unitId: app.unitId("praia"),
	});
	for (const name of ["Editar", "Lojas", "Ingredientes", "Categorias e etiquetas", "Excluir"])
		await expect(action(page, "Café coado", name)).toBeHidden();
	await expect(page.getByRole("button", { name: "Adicionar produto" })).toBeHidden();
});

test("the kitchen is sent to the orders", async ({ page }) => {
	const app = await openApp(page, { role: "kitchen" });
	stubOrders(app);
	await app.goto(PATH);
	await expect(page).toHaveURL(/\/admin\/orders/);
});
