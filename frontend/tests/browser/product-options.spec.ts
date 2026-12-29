import type { Page } from "@playwright/test";
import products from "./support/api/domains/products";
import unitProducts from "./support/api/domains/unit-products";
import { type App, expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import { choose, closesEveryWay, dialog, dismissAlert, selectUnit, typeNumber } from "./support/panel";

covers({
	modals: [
		"AddOptionModal",
		"CopyOptionGroupModal",
		"ProductOptionAvailabilityModal",
		"ProductOptionsModal",
		"ProductUnitOverrideModal",
	],
});

const PATH = "/admin/products";
const action = (page: Page, title: string, name: string) =>
	page.getByRole("row", { name: new RegExp(title) }).getByRole("button", { exact: true, name });
const groups = (app: App, productId = "bolo") =>
	app.api.state(products).optionGroups.filter(group => group.productId === productId);

/** Opens the edit modal of the cake, whose options are edited there. */
async function openEditor(page: Page, title = "Bolo de rolo") {
	await action(page, title, "Editar").click();
	const editor = dialog(page, "Editar produto");
	await expect(editor.getByRole("button", { name: "Copiar de outro produto" })).toBeVisible();
	return editor;
}

/** Opens the group "Cobertura" from the edit modal. */
async function openGroup(page: Page) {
	await dialog(page, "Editar produto").getByRole("button", { exact: true, name: "Editar" }).first().click();
	const modal = dialog(page, "Editar customização");
	await expect(modal).toBeVisible();
	return modal;
}

test("adds, renames and deletes a group", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(PATH);
	const editor = await openEditor(page, "Café coado");
	const name = editor.getByPlaceholder("Ex: Escolha o sabor");
	const add = editor.getByRole("button", { exact: true, name: "Adicionar" });
	await expect(add).toBeDisabled();
	await name.fill("Tamanho");
	const recover = app.api.fail("POST /products/{productId}/option-groups", 500);
	await add.click();
	await expect(page.getByText("Não foi possível salvar a customização. Tente novamente.")).toBeVisible();
	await expect(name).toHaveValue("Tamanho");
	recover();
	await add.click();
	await expect(editor.getByText("Tamanho")).toBeVisible();
	await expect(editor.getByText(/^0 opç/)).toBeVisible();

	await closesEveryWay(page, "Editar customização", () => openGroup(page).then(() => undefined), [
		"Descartar alterações",
		"Fechar",
	]);
	const modal = await openGroup(page);
	const save = modal.getByRole("button", { exact: true, name: "Salvar" });
	await modal.getByLabel(/^Nome/).fill("");
	await expect(save).toBeDisabled();
	await modal.getByLabel(/^Nome/).fill("Tamanho do copo");
	await modal.getByLabel("Obrigatório").check();
	await typeNumber(modal.getByLabel("Máximo"), "1");
	// With a single choice there is neither a price rule nor repetition.
	await expect(modal.getByText("Regra de preço")).toBeHidden();
	await expect(modal.getByLabel("Permitir repetições")).toBeHidden();
	await save.click();
	await expect(modal).toBeHidden();
	await expect(editor.getByText("Tamanho do copo")).toBeVisible();
	expect(groups(app, "cafe")[0]).toMatchObject({ maxSelect: 1, name: "Tamanho do copo", required: true });

	const remove = editor.getByRole("button", { exact: true, name: "Excluir" });
	await remove.click();
	expect(groups(app, "cafe")).toHaveLength(1);
	await remove.click();
	await expect(editor.getByText("Tamanho do copo")).toBeHidden();
	expect(groups(app, "cafe")).toHaveLength(0);
});

test("the limit, the price rule and the repetition of a group are kept", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(PATH);
	await openEditor(page);
	const modal = await openGroup(page);
	await typeNumber(modal.getByLabel("Máximo"), "3");
	await modal.getByRole("button", { name: /Regra de preço/ }).click();
	await page.getByRole("option", { name: "Maior preço" }).click();
	await modal.getByLabel("Permitir repetições").check();
	await modal.getByRole("button", { exact: true, name: "Salvar" }).click();
	await expect(modal).toBeHidden();
	expect(groups(app)[0]).toMatchObject({ allowRepeatSelection: true, maxSelect: 3, priceRule: "highest" });
	await openGroup(page);
	await typeNumber(modal.getByLabel("Máximo"), "");
	await modal.getByRole("button", { exact: true, name: "Salvar" }).click();
	await expect(modal).toBeHidden();
	expect(groups(app)[0]?.maxSelect).toBeNull();
});

test("adds an option in its modal, which closes in every way", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(PATH);
	await openEditor(page);
	const group = await openGroup(page);
	const open = () => group.getByRole("button", { name: "Adicionar opção" }).click();
	await closesEveryWay(page, "Adicionar opção", open, ["Descartar alterações", "Fechar"]);
	await open();
	const modal = dialog(page, "Adicionar opção");
	const add = modal.getByRole("button", { name: "Adicionar opção" });
	await expect(add).toBeDisabled();
	await modal.getByLabel(/^Nome/).fill("Doce de leite");
	await modal.getByLabel("Descrição").fill("Cremoso");
	await typeNumber(modal.getByLabel("Valor"), "450");
	await modal.getByLabel("Disponível", { exact: true }).uncheck();
	const recover = app.api.fail("POST /products/{productId}/option-groups/{groupId}/options", 500);
	await add.click();
	await expect(page.getByText("Não foi possível salvar a customização. Tente novamente.")).toBeVisible();
	await expect(modal.getByLabel(/^Nome/)).toHaveValue("Doce de leite");
	recover();
	await add.click();
	await expect(modal).toBeHidden();
	await expect(group.getByText("Doce de leite")).toBeVisible();
	expect(groups(app)[0]?.options.at(-1)).toMatchObject({
		available: false,
		description: "Cremoso",
		name: "Doce de leite",
		priceDeltaCents: 450,
		sortOrder: 2,
	});
});

test("edits, pauses, reorders and deletes an option", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(PATH);
	await openEditor(page);
	const group = await openGroup(page);
	const names = () => groups(app)[0]?.options.map(option => option.name);
	const open = () => group.getByRole("button", { exact: true, name: "Editar" }).first().click();
	await closesEveryWay(page, "Chocolate", open, ["Descartar alterações", "Fechar"]);
	await open();
	const modal = dialog(page, "Chocolate");
	await modal.getByLabel(/^Nome/).fill("Chocolate amargo");
	await typeNumber(modal.getByLabel("Valor"), "350");
	await modal.getByRole("button", { exact: true, name: "Salvar" }).click();
	await expect(modal).toBeHidden();
	await expect(group.getByText("Chocolate amargo")).toBeVisible();
	expect(groups(app)[0]?.options[0]).toMatchObject({ name: "Chocolate amargo", priceDeltaCents: 350 });

	await group.getByRole("button", { name: "Pausar customização" }).first().click();
	await expect(group.getByRole("button", { name: "Retomar customização" })).toBeVisible();
	expect(groups(app)[0]?.options[0]?.available).toBe(false);

	const handle = group.getByRole("button", { name: "Arraste para ordenar" }).first();
	await handle.focus();
	await handle.press("Space");
	await expect(async () => {
		await page.keyboard.press("ArrowDown");
		await expect(page.getByText(/was moved over droppable area goiabada/)).toBeAttached({ timeout: 500 });
	}).toPass();
	await page.keyboard.press("Space");
	await expect.poll(names).toEqual(["Goiabada", "Chocolate amargo"]);

	await expect(group.getByText(/^(Chocolate amargo|Goiabada)$/)).toHaveText(["Goiabada", "Chocolate amargo"]);

	const remove = group.getByRole("button", { exact: true, name: "Excluir" }).first();
	await remove.click();
	expect(names()).toHaveLength(2);
	await remove.click();
	await expect.poll(names).toEqual(["Chocolate amargo"]);
	await expect(group.getByText("Goiabada", { exact: true })).toBeHidden();
});

test("copies a group from another product, independent of the original", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(PATH);
	const editor = await openEditor(page, "Café coado");
	const open = () => editor.getByRole("button", { name: "Copiar de outro produto" }).click();
	await closesEveryWay(page, "Copiar customização", open, ["Cancelar", "Fechar"]);
	await open();
	const modal = dialog(page, "Copiar customização");
	const copy = modal.getByRole("button", { exact: true, name: "Copiar" });
	await expect(copy).toBeDisabled();
	await choose(modal.getByRole("button", { name: "Produto de origem" }), "Bolo de rolo");
	await choose(modal.getByRole("button", { exact: true, name: "Customização" }), "Cobertura (2 opções)");
	const recover = app.api.fail("POST /products/{productId}/option-groups/copy", 500);
	await copy.click();
	await expect(page.getByText("Não foi possível salvar a customização. Tente novamente.")).toBeVisible();
	recover();
	await copy.click();
	await expect(modal).toBeHidden();
	await expect(editor.getByText("Cobertura")).toBeVisible();
	await expect(editor.getByText("2 opções")).toBeVisible();
	expect(groups(app)).toHaveLength(1);
	expect(groups(app, "cafe")[0]?.id).not.toBe("cobertura");
});

test("a product without options has none to copy", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(PATH);
	const editor = await openEditor(page);
	await editor.getByRole("button", { name: "Copiar de outro produto" }).click();
	const modal = dialog(page, "Copiar customização");
	await choose(modal.getByRole("button", { name: "Produto de origem" }), "Café coado");
	await expect(modal.getByText("O produto selecionado não tem customizações.")).toBeVisible();
	await expect(modal.getByRole("button", { exact: true, name: "Copiar" })).toBeDisabled();
});

test("the options say when they could not be loaded", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.fail("GET /products/{productId}/option-groups", 500);
	await app.goto(PATH);
	await action(page, "Bolo de rolo", "Editar").click();
	await expect(page.getByText("Não foi possível carregar os detalhes das customizações.")).toBeVisible({
		timeout: 15_000,
	});
});

test("the attendant pauses one option in the unit at hand", async ({ page }) => {
	const app = await openApp(page, { role: "attendant", units: ["centro", "praia"] });
	await selectUnit(page, app.unitId("centro"));
	await app.goto(PATH);
	await expect(action(page, "Café coado", "Pausar customizações")).toBeHidden();
	const open = () => action(page, "Bolo de rolo", "Pausar customizações").click();
	await closesEveryWay(page, "Pausar customizações", open, ["Fechar"]);
	await open();
	const modal = dialog(page, "Pausar customizações");
	await expect(modal.getByText("A pausa vale apenas para esta unidade.")).toBeVisible();
	const recover = app.api.fail("PATCH /products/{productId}/options/{optionId}/availability", 500);
	await modal.getByRole("button", { name: "Pausar customização" }).first().click();
	await dismissAlert(page, "Não foi possível atualizar a customização.");
	recover();
	await modal.getByRole("button", { name: "Pausar customização" }).first().click();
	await expect(page.getByText("Chocolate foi pausada.")).toBeVisible();
	await expect(modal.getByText("Indisponível")).toBeVisible();
	expect(groups(app)[0]?.options[0]?.available).toBe(true);
	expect(app.api.state(unitProducts).unitProducts[0]?.optionOverrides).toMatchObject([
		{ available: false, optionId: "chocolate" },
	]);
	await modal.getByRole("button", { name: "Retomar customização" }).click();
	await expect(page.getByText("Chocolate voltou a ser oferecida.")).toBeVisible();
});

const OVERRIDE = "Editar Bolo de rolo em Aurora Centro";

async function openOverride(page: Page) {
	await action(page, "Bolo de rolo", "Editar").click();
	const modal = dialog(page, OVERRIDE);
	await expect(modal.getByText("Cobertura")).toBeVisible();
	return modal;
}

test("with a unit chosen, the edition changes only that unit", async ({ page }) => {
	const app = await openApp(page, { role: "manager", units: ["centro", "praia"] });
	await selectUnit(page, app.unitId("centro"));
	await app.goto(PATH);
	await closesEveryWay(page, OVERRIDE, () => action(page, "Bolo de rolo", "Editar").click(), [
		"Cancelar",
		"Fechar",
	]);
	const modal = await openOverride(page);
	await typeNumber(modal.getByLabel("Preço nesta unidade"), "2550");
	await typeNumber(modal.getByLabel("Cashback nesta unidade"), "300");
	await modal.getByLabel("Horário próprio nesta unidade").check();
	await modal.getByLabel("Disponível a partir de").fill("08:00");
	await modal.getByLabel("Exibir Goiabada nesta unidade").uncheck();
	await modal.getByPlaceholder("Chocolate").fill("Chocolate belga");
	await typeNumber(modal.getByLabel("Valor: Chocolate"), "400");
	await modal.getByRole("button", { name: "Adicionar adicional da unidade" }).click();
	await modal.getByPlaceholder("Ex: Bacon extra").fill("Nozes");
	await typeNumber(modal.getByLabel("Valor", { exact: true }), "250");
	const recover = app.api.fail("PATCH /units/{unitId}/products/{unitProductId}", 500);
	await modal.getByRole("button", { name: "Salvar na unidade" }).click();
	await expect(modal.getByText("Não foi possível salvar as alterações da unidade.")).toBeVisible();
	await expect(modal.getByLabel("Preço nesta unidade")).toHaveValue("R$ 25,50");
	recover();
	await modal.getByRole("button", { name: "Salvar na unidade" }).click();
	await expect(modal).toBeHidden();
	const row = page.getByRole("row", { name: /Bolo de rolo/ });
	await expect(row).toContainText("R$ 25,50");
	await expect(row).toContainText("Personalizado");

	const [here, , there] = app.api.state(unitProducts).unitProducts;
	expect(here).toMatchObject({
		additionalOptions: [{ groupId: "cobertura", name: "Nozes", priceDeltaCents: 250 }],
		availableFrom: "08:00",
		cashbackPercentOverride: 3,
		excludedOptionIds: ["goiabada"],
		optionOverrides: [{ name: "Chocolate belga", optionId: "chocolate", priceDeltaCents: 400 }],
		priceCentsOverride: 2550,
		windowOverridden: true,
	});
	expect(there).toMatchObject({ optionOverrides: [], priceCentsOverride: null });
	expect(app.api.state(products).products[0]?.basePriceCents).toBe(2000);
});

test("what is emptied in a unit goes back to the value of the product", async ({ page }) => {
	const app = await openApp(page, { role: "manager" });
	Object.assign(app.api.state(unitProducts).unitProducts[0]!, {
		cashbackPercentOverride: 3,
		optionOverrides: [
			{
				available: null,
				description: null,
				imageUrl: null,
				maxPerItem: null,
				name: "Chocolate belga",
				optionId: "chocolate",
				priceDeltaCents: 400,
				sortOrder: null,
			},
		],
		priceCentsOverride: 2550,
	});
	await app.goto(PATH);
	const modal = await openOverride(page);
	await typeNumber(modal.getByLabel("Preço nesta unidade"), "");
	await typeNumber(modal.getByLabel("Cashback nesta unidade"), "");
	await modal.getByPlaceholder("Chocolate").fill("");
	await typeNumber(modal.getByLabel("Valor: Chocolate"), "");
	await modal.getByRole("button", { name: "Salvar na unidade" }).click();
	await expect(modal).toBeHidden();
	expect(app.api.state(unitProducts).unitProducts[0]).toMatchObject({
		cashbackPercentOverride: null,
		optionOverrides: [],
		priceCentsOverride: null,
	});
	await expect(page.getByRole("row", { name: /Bolo de rolo/ })).toContainText("R$ 20,00");
});

test("an option paused in the unit stays paused after editing the product there", async ({ page }) => {
	const app = await openApp(page, { role: "manager" });
	await app.goto(PATH);
	await action(page, "Bolo de rolo", "Pausar customizações").click();
	const pause = dialog(page, "Pausar customizações");
	await pause.getByRole("button", { name: "Pausar customização" }).first().click();
	await expect(pause.getByText("Indisponível")).toBeVisible();
	await pause.getByRole("button", { name: "Fechar" }).click();
	await expect(pause).toBeHidden();
	const modal = await openOverride(page);
	await modal.getByRole("button", { name: "Salvar na unidade" }).click();
	await expect(modal).toBeHidden();
	expect(app.api.state(unitProducts).unitProducts[0]?.optionOverrides).toMatchObject([
		{ available: false, optionId: "chocolate" },
	]);
});

test("the extras of a unit keep what this edition does not show", async ({ page }) => {
	const app = await openApp(page, { role: "manager" });
	const extra = {
		available: true,
		description: "Picadas",
		groupId: "cobertura",
		imageUrl: `https://cdn.${app.company.domain}/nozes.svg`,
		maxPerItem: 2,
		name: "Nozes",
		priceDeltaCents: 250,
		sortOrder: 4,
	};
	app.api.state(unitProducts).unitProducts[0]!.additionalOptions = [{ ...extra, id: "nozes" }];
	await app.goto(PATH);
	const modal = await openOverride(page);
	await modal.getByRole("button", { name: "Salvar na unidade" }).click();
	await expect(modal).toBeHidden();
	expect(app.api.state(unitProducts).unitProducts[0]?.additionalOptions).toMatchObject([extra]);
});

test("a name typed right before saving is not lost", async ({ page }) => {
	const app = await openApp(page, { role: "manager" });
	await app.goto(PATH);
	const modal = await openOverride(page);
	await modal.getByRole("button", { name: "Adicionar adicional da unidade" }).click();
	await modal.getByPlaceholder("Chocolate").fill("Chocolate belga");
	await modal.getByPlaceholder("Ex: Bacon extra").fill("Nozes");
	await modal.getByRole("button", { name: "Salvar na unidade" }).click();
	await expect(modal).toBeHidden();
	expect(app.api.state(unitProducts).unitProducts[0]).toMatchObject({
		additionalOptions: [{ name: "Nozes" }],
		optionOverrides: [{ name: "Chocolate belga" }],
	});
});
