import products from "./support/api/domains/products";
import tags from "./support/api/domains/tags";
import { expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import { closesEveryWay, dialog, dismissAlert, stubOrders } from "./support/panel";

covers({ screens: ["/admin/tags"] });

const PATH = "/admin/tags";

test("lists the tags with colour, hours and products, and searches by name", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.state(tags).tags[1]!.availableUntil = "15:00";
	await app.goto(PATH);
	const row = page.getByRole("row", { name: /Vegano/ });
	await expect(row).toContainText("#22c55e");
	await expect(row).toContainText("início do expediente – 15:00");
	await expect(row.getByRole("button", { name: "1 produto" })).toBeVisible();
	await page.getByLabel("Buscar etiquetas").fill("NOVI");
	await expect(row).toBeHidden();
	await expect(page.getByRole("row", { name: /Novidade/ })).toBeVisible();
});

test("shows the loading, empty and failed states", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.state(tags).tags = [];
	const release = app.api.hold("GET /tags");
	await app.goto(PATH);
	await expect(page.getByRole("heading", { exact: true, name: "Etiquetas" })).toBeVisible();
	await expect(page.getByText("Nenhuma etiqueta ainda.")).toBeHidden();
	release();
	await expect(page.getByText("Nenhuma etiqueta ainda.")).toBeVisible();

	app.api.fail("GET /tags", 500);
	await page.reload();
	await expect(page.getByText("Não foi possível carregar as etiquetas.")).toBeVisible({ timeout: 15_000 });
});

test("creates a tag with the chosen colour and keeps the form when the server fails", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const recover = app.api.fail("POST /tags", 500);
	await app.goto(PATH);
	const name = page.getByPlaceholder("Ex: Vegano");
	const color = page.getByPlaceholder("#22c55e");
	const submit = page.getByRole("button", { name: "Adicionar etiqueta" });
	await expect(submit).toBeDisabled();
	await name.fill("Sem glúten");
	await color.fill("#0055ff");
	await submit.click();
	await expect(page.getByText("Não foi possível criar a etiqueta.")).toBeVisible();
	await expect(name).toHaveValue("Sem glúten");
	await expect(color).toHaveValue("#0055ff");

	recover();
	await submit.click();
	await expect(page.getByRole("row", { name: /Sem glúten/ })).toContainText("#0055ff");
	await expect(name).toHaveValue("");
	expect(app.api.callsTo("POST /tags").at(-1)?.body).toEqual({ color: "#0055ff", name: "Sem glúten" });
});

test("edits name, colour and hours, and gives up without saving", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(PATH);
	const edit = page.getByRole("row", { name: /Vegano/ }).getByRole("button", { name: "Editar" });
	const table = page.getByRole("table");
	const name = table.getByLabel("Nome", { exact: true });
	await edit.click();
	await name.fill("Outra");
	await table.getByRole("button", { name: "Cancelar" }).click();
	await expect(page.getByRole("row", { name: /Vegano/ })).toBeVisible();
	expect(app.api.callsTo("PATCH /tags/{tagId}")).toEqual([]);

	await edit.click();
	const save = table.getByRole("button", { name: "Salvar" });
	await name.fill(" ");
	await expect(save).toBeDisabled();
	await name.fill("Vegetariano");
	await table.getByPlaceholder("#22c55e").fill("#aa00aa");
	await table.getByLabel("Disponível até").fill("22:30");
	const recover = app.api.fail("PATCH /tags/{tagId}", 500);
	await save.click();
	await expect(page.getByText("Não foi possível salvar a etiqueta.")).toBeVisible();
	await expect(name).toHaveValue("Vegetariano");
	recover();
	await save.click();
	const row = page.getByRole("row", { name: /Vegetariano/ });
	await expect(row).toContainText("#aa00aa");
	await expect(row).toContainText("início do expediente – 22:30");
	expect(app.api.callsTo("PATCH /tags/{tagId}").at(-1)?.body).toEqual({
		availableFrom: null,
		availableUntil: "22:30",
		color: "#aa00aa",
		name: "Vegetariano",
	});
});

test("deletes only after confirming, and says when it could not", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const recover = app.api.fail("DELETE /tags/{tagId}", 500);
	await app.goto(PATH);
	const row = page.getByRole("row", { name: /Novidade/ });
	const remove = row.getByRole("button", { name: "Excluir" });
	await remove.click();
	expect(app.api.callsTo("DELETE /tags/{tagId}")).toEqual([]);
	await remove.click();
	await dismissAlert(page, "Não foi possível excluir a etiqueta.");
	await expect(row).toBeVisible();
	recover();
	await remove.click();
	await remove.click();
	await expect(row).toBeHidden();
	await expect(page.getByText("Etiqueta excluída.")).toBeVisible();
});

test("pauses the products of the tag; without products there is nothing to pause", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(PATH);
	await expect(
		page.getByRole("row", { name: /Novidade/ }).getByRole("button", { name: /todos/ }),
	).toBeHidden();
	const row = page.getByRole("row", { name: /Vegano/ });
	await row.getByRole("button", { name: "Pausar todos" }).click();
	await expect(page.getByText("1 produto pausado.")).toBeVisible();
	await row.getByRole("button", { name: "Retomar todos" }).click();
	await expect(page.getByText("1 produto retomado.")).toBeVisible();
	expect(app.api.callsTo("PATCH /products/availability").map(call => call.body)).toEqual([
		{ available: false, tagId: "vegano" },
		{ available: true, tagId: "vegano" },
	]);
});

test("associates products in the modal, which closes in every way", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(PATH);
	const row = page.getByRole("row", { name: /Vegano/ });
	const open = () => row.getByRole("button", { name: "1 produto" }).click();
	await closesEveryWay(page, "Produtos de Vegano", open, ["Descartar", "Fechar"]);
	await open();
	const modal = dialog(page, "Produtos de Vegano");
	await modal.getByLabel("Café coado").uncheck();
	await modal.getByLabel("Bolo de rolo").check();
	await modal.getByRole("button", { name: "Salvar associações" }).click();
	await expect(page.getByText("Associações atualizadas.")).toBeVisible();
	await expect(modal).toBeHidden();
	expect(app.api.state(products).products.map(each => [each.id, each.tagIds])).toEqual([
		["bolo", ["vegano"]],
		["cafe", []],
	]);
});

test("the attendant only pauses", async ({ page }) => {
	const app = await openApp(page, { role: "attendant" });
	await app.goto(PATH);
	const row = page.getByRole("row", { name: /Vegano/ });
	await expect(row.getByRole("button", { name: "Pausar todos" })).toBeVisible();
	await expect(row.getByRole("button", { name: "Editar" })).toBeHidden();
	await expect(row.getByRole("button", { name: "Excluir" })).toBeHidden();
	await expect(page.getByRole("button", { name: "Adicionar etiqueta" })).toBeHidden();
});

test("the kitchen is sent to the orders", async ({ page }) => {
	const app = await openApp(page, { role: "kitchen" });
	stubOrders(app);
	await app.goto(PATH);
	await expect(page).toHaveURL(/\/admin\/orders/);
});
