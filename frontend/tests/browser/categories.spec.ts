import categories, { makeCategory } from "./support/api/domains/categories";
import products from "./support/api/domains/products";
import unitProducts from "./support/api/domains/unit-products";
import { expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import { closesEveryWay, dialog, dismissAlert, selectUnit, stubOrders } from "./support/panel";

covers({ screens: ["/admin/categories"] });

const PATH = "/admin/categories";

test("lists the categories in menu order and searches by category or product", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.state(categories).categories = [
		makeCategory({ id: "bebidas", name: "Bebidas", position: 1 }),
		makeCategory({ availableFrom: "18:00", id: "doces", name: "Doces" }),
	];
	await app.goto(PATH);
	const rows = page.getByRole("table").getByRole("row");
	await expect(rows.nth(1)).toContainText("Doces");
	await expect(rows.nth(1)).toContainText("18:00 – fim do expediente");
	await expect(rows.nth(2)).toContainText("Bebidas");
	await expect(rows.nth(2)).toContainText("Horário do expediente");

	const search = page.getByLabel("Buscar categorias");
	await search.fill("café");
	await expect(page.getByRole("row", { name: /Bebidas/ })).toBeVisible();
	await expect(page.getByRole("row", { name: /Doces/ })).toBeHidden();
	await search.fill("pizza");
	await expect(page.getByText("Nenhuma categoria encontrada.")).toBeVisible();
});

test("shows the loading, empty and failed states", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.state(categories).categories = [];
	const release = app.api.hold("GET /categories");
	await app.goto(PATH);
	await expect(page.getByRole("heading", { exact: true, name: "Categorias" })).toBeVisible();
	await expect(page.getByText("Nenhuma categoria ainda.")).toBeHidden();
	release();
	await expect(page.getByText("Nenhuma categoria ainda.")).toBeVisible();

	app.api.fail("GET /categories", 500);
	await page.reload();
	await expect(page.getByText("Não foi possível carregar as categorias.")).toBeVisible({ timeout: 15_000 });
});

test("creates a category and keeps the name when the server fails", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const recover = app.api.fail("POST /categories", 500);
	await app.goto(PATH);
	const name = page.getByPlaceholder("Ex: Bebidas");
	const submit = page.getByRole("button", { name: "Adicionar categoria" });
	await expect(submit).toBeDisabled();
	await name.fill("Salgados");
	await submit.click();
	await expect(page.getByText("Não foi possível criar a categoria.")).toBeVisible();
	await expect(name).toHaveValue("Salgados");

	recover();
	await submit.click();
	await expect(page.getByRole("row", { name: /Salgados/ })).toBeVisible();
	await expect(name).toHaveValue("");
	await expect(page.getByText("Não foi possível criar a categoria.")).toBeHidden();
	expect(app.api.callsTo("POST /categories").at(-1)?.body).toEqual({ name: "Salgados" });
});

test("edits the name and the hours, and gives up without saving", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(PATH);
	const row = page.getByRole("row", { name: /Doces|Salvar/ }).first();
	await row.getByRole("button", { name: "Editar" }).click();
	const name = page.getByRole("table").getByLabel("Nome", { exact: true });
	await name.fill("Outra");
	await page.getByRole("button", { exact: true, name: "Cancelar" }).click();
	await expect(page.getByRole("row", { name: /Doces/ })).toBeVisible();
	expect(app.api.callsTo("PATCH /categories/{categoryId}")).toEqual([]);

	await page.getByRole("row", { name: /Doces/ }).getByRole("button", { name: "Editar" }).click();
	await name.fill("  ");
	await expect(page.getByRole("button", { exact: true, name: "Salvar" })).toBeDisabled();
	await name.fill("Sobremesas");
	await page.getByLabel("Disponível a partir de").fill("18:00");
	const recover = app.api.fail("PATCH /categories/{categoryId}", 500);
	await page.getByRole("button", { exact: true, name: "Salvar" }).click();
	await expect(page.getByText("Não foi possível salvar a categoria.")).toBeVisible();
	await expect(name).toHaveValue("Sobremesas");
	recover();
	await page.getByRole("button", { exact: true, name: "Salvar" }).click();
	await expect(page.getByRole("row", { name: /Sobremesas/ })).toContainText("18:00 – fim do expediente");
	expect(app.api.callsTo("PATCH /categories/{categoryId}").at(-1)?.body).toEqual({
		availableFrom: "18:00",
		availableUntil: null,
		name: "Sobremesas",
	});
});

test("deletes only after confirming, and says when it could not", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const recover = app.api.fail("DELETE /categories/{categoryId}", 500);
	await app.goto(PATH);
	const row = page.getByRole("row", { name: /Bebidas/ });
	const remove = row.getByRole("button", { name: "Excluir" });
	await remove.click();
	await expect(page.getByText("Excluir categoria Bebidas?").first()).toBeVisible();
	expect(app.api.callsTo("DELETE /categories/{categoryId}")).toEqual([]);
	await remove.click();
	await dismissAlert(page, "Não foi possível excluir a categoria.");
	await expect(row).toBeVisible();

	recover();
	await remove.click();
	await remove.click();
	await expect(row).toBeHidden();
	await expect(page.getByText("Categoria excluída.")).toBeVisible();
});

test("reorders with the keyboard and keeps the order after reloading", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(PATH);
	const rows = page.getByRole("table").getByRole("row");
	await expect(rows.nth(1)).toContainText("Doces");
	const handle = rows.nth(1).getByRole("button", { name: "Arrastar para reordenar" });
	await handle.focus();
	await handle.press("Space");
	await expect(handle).toHaveAttribute("aria-pressed", "true");
	await expect(async () => {
		await page.keyboard.press("ArrowDown");
		await expect(page.getByRole("status").filter({ hasText: "over droppable area bebidas" })).toBeAttached({
			timeout: 500,
		});
	}).toPass();
	await page.keyboard.press("Space");
	await expect(page.getByText("Ordem das categorias atualizada.")).toBeVisible();
	await page.reload();
	await expect(rows.nth(1)).toContainText("Bebidas");
	expect(app.api.callsTo("PUT /categories/order").map(call => call.body)).toEqual([
		{ categoryIds: ["bebidas", "doces"] },
	]);
	await page.getByLabel("Buscar categorias").fill("bebidas");
	await expect(page.getByRole("button", { name: "Arrastar para reordenar" })).toHaveCount(1);
	await expect(page.getByRole("button", { name: "Arrastar para reordenar" })).toBeDisabled();
});

test("pauses and resumes everything of the category in the chosen unit only", async ({ page }) => {
	const app = await openApp(page, { role: "owner", units: ["centro", "praia"] });
	await selectUnit(page, app.unitId("centro"));
	await app.goto(PATH);
	const row = page.getByRole("row", { name: /Doces/ });
	await row.getByRole("button", { name: "Pausar todos" }).click();
	await expect(page.getByText("1 produto pausado.")).toBeVisible();
	const sold = app.api.state(unitProducts).unitProducts.filter(each => each.productId === "bolo");
	expect(sold.map(each => [each.unitId, each.available])).toEqual([
		[app.unitId("centro"), false],
		[app.unitId("praia"), true],
	]);
	app.api.fail("PATCH /products/availability", 500);
	await row.getByRole("button", { name: "Retomar todos" }).click();
	await dismissAlert(page, "Não foi possível atualizar a disponibilidade dos produtos.");
	await expect(row.getByRole("button", { name: "Retomar todos" })).toBeVisible();
});

test("associates products in the modal, which closes in every way", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(PATH);
	const row = page.getByRole("row", { name: /Doces/ });
	const modal = dialog(page, "Produtos de Doces");
	await closesEveryWay(
		page,
		"Produtos de Doces",
		() => row.getByRole("button", { name: "1 produto" }).click(),
		["Descartar", "Fechar"],
	);

	await row.getByRole("button", { name: "1 produto" }).click();
	await expect(modal.getByLabel("Bolo de rolo")).toBeChecked();
	await modal.getByPlaceholder("Buscar produto por nome").fill("café");
	await expect(modal.getByLabel("Bolo de rolo")).toBeHidden();
	await modal.getByLabel("Café coado").check();
	await expect(modal.getByText("2 produtos selecionados")).toBeVisible();
	const recover = app.api.fail("PATCH /products/{productId}", 500);
	await modal.getByRole("button", { name: "Salvar associações" }).click();
	await expect(page.getByText("Não foi possível salvar as associações.")).toBeVisible();
	await expect(modal.getByLabel("Café coado")).toBeChecked();
	recover();
	await modal.getByRole("button", { name: "Salvar associações" }).click();
	await expect(modal).toBeHidden();
	await expect(row.getByRole("button", { name: "2 produtos" })).toBeVisible();
	// The other category of the product is kept.
	expect(app.api.state(products).products.find(each => each.id === "cafe")?.categoryIds).toEqual([
		"bebidas",
		"doces",
	]);
});

test("the attendant only pauses, and sees the associations without changing them", async ({ page }) => {
	const app = await openApp(page, { role: "attendant" });
	await app.goto(PATH);
	const row = page.getByRole("row", { name: /Doces/ });
	await expect(row.getByRole("button", { name: "Pausar todos" })).toBeVisible();
	for (const name of ["Editar", "Excluir", "Arrastar para reordenar"])
		await expect(page.getByRole("button", { name })).toBeHidden();
	await expect(page.getByRole("button", { name: "Adicionar categoria" })).toBeHidden();
	await row.getByRole("button", { name: "1 produto" }).click();
	const modal = dialog(page, "Produtos de Doces");
	await expect(modal.getByText("Sem permissão para alterar associações.")).toBeVisible();
	await expect(modal.getByLabel("Bolo de rolo")).toBeDisabled();
	await expect(modal.getByRole("button", { name: "Salvar associações" })).toBeHidden();
});

for (const role of ["kitchen", "courier"] as const)
	test(`${role} is sent to the orders`, async ({ page }) => {
		const app = await openApp(page, { role });
		stubOrders(app);
		await app.goto(PATH);
		await expect(page).toHaveURL(/\/admin\/orders/);
	});
