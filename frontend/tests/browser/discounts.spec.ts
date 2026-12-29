import type { Page } from "@playwright/test";
import discounts, { makeDiscount } from "./support/api/domains/discounts";
import { type App, expect, type OpenOptions, openApp, test } from "./support/app";
import { createdAt } from "./support/company";
import { covers } from "./support/coverage";
import {
	choose,
	closesEveryWay,
	confirmTwice,
	dismissAlert,
	loadsAndFails,
	press,
	silencePanelHome,
	toast,
} from "./support/management";

covers({ screens: ["/admin/discounts"] });

const path = "/admin/discounts";
const row = (page: Page, name: string) => page.getByRole("row", { name: new RegExp(name) });
const form = (page: Page) =>
	page.locator("form").filter({ has: page.getByRole("button", { name: "Criar desconto" }) });
const editor = (page: Page) => page.getByRole("dialog", { exact: true, name: "Editar" });

/** The catalog the discounts point to. */
async function open(page: Page, options: OpenOptions = {}): Promise<App> {
	const app = await openApp(page, { role: "owner", ...options });
	const dates = { availableFrom: null, availableUntil: null, createdAt, updatedAt: createdAt };
	const companyId = app.company.slug;
	app.api.override("GET /products", () =>
		["Bolo de rolo", "Pão de queijo"].map((title, index) => ({
			...dates,
			basePriceCents: 2000,
			cashbackPercentOverride: null,
			categories: [],
			companyId,
			description: "",
			id: index ? "bread" : "product",
			imageUrl: "",
			optionGroupCount: 0,
			optionGroups: [],
			popularity: 0,
			slug: `item-${index}`,
			tags: [],
			title,
			unitAvailability: [],
		})),
	);
	app.api.override("GET /categories", () => [
		{ ...dates, companyId, id: "sweets", imageUrl: "", name: "Doces", position: 0, products: [] },
	]);
	app.api.override("GET /tags", () => [
		{ ...dates, color: "#aa0000", companyId, id: "vegan", name: "Vegano", products: [] },
	]);
	return app;
}

async function pick(page: Page, target: string, options: string[]) {
	const picker = page.getByRole("dialog", { exact: true, name: target });
	await expect(picker).toBeVisible();
	for (const option of options) await picker.getByLabel(option).press("Space");
	await picker.getByRole("button", { name: "Confirmar" }).press("Enter");
	await expect(picker).toBeHidden();
}

test("each discount shows its kind, value, targets, units and period", async ({ page }) => {
	const app = await open(page, { units: ["centro", "praia"] });
	app.api.state(discounts).discounts = [
		makeDiscount({ id: "a", productIds: ["product", "bread"], tagIds: ["vegan"] }),
		makeDiscount({
			active: false,
			categoryIds: ["sweets"],
			endsAt: new Date(2027, 4, 31, 23, 59).toISOString(),
			id: "b",
			kind: "fake",
			name: "Riscado",
			productIds: [],
			type: "fixed",
			unitIds: [app.unitId("praia")],
			value: 500,
		}),
	];
	await app.goto(path);
	await expect(row(page, "Semana do bolo").getByRole("cell")).toContainText([
		"Semana do bolo",
		"Real",
		"20%",
		"2 produtos · 1 etiqueta",
		"Todas as unidades",
		"Sempre",
		"",
	]);
	await expect(row(page, "Riscado").getByRole("cell")).toContainText([
		"Inativo",
		"Falso (preço riscado)",
		"R$ 5,00",
		"1 categoria",
		"Padaria Aurora Praia",
		"… – 31/05/2027, 23:59:00",
		"",
	]);
});

test("without discounts the screen says so", async ({ page }) => {
	const app = await open(page);
	app.api.state(discounts).discounts = [];
	await app.goto(path);
	await expect(page.getByText("Nenhum desconto ainda.")).toBeVisible();
});

test("shows the loading state and the failure of the API", async ({ page }) => {
	const app = await open(page);
	await loadsAndFails(app, {
		error: "Não foi possível carregar os descontos.",
		key: "GET /discounts",
		path,
	});
	await page.reload();
	await expect(row(page, "Semana do bolo")).toBeVisible();
});

test("a discount is created for the chosen targets, units and period", async ({ page }) => {
	const app = await open(page, { units: ["centro", "praia"] });
	await app.goto(path);
	const create = form(page).getByRole("button", { name: "Criar desconto" });
	await form(page).getByLabel("Nome").fill("Festa junina");
	await choose(form(page).getByLabel("Tipo de desconto"), "Falso (preço riscado)");
	await expect(form(page).getByText('exibe um preço "de" maior riscado')).toBeVisible();
	await choose(form(page).getByLabel("Tipo de valor"), "Valor fixo");
	await form(page).getByLabel("Valor do desconto").fill("350");
	await expect(create).toBeDisabled();

	await form(page).getByRole("button", { name: "Produtos: Nenhum produto" }).press("Enter");
	await pick(page, "Produtos", ["Pão de queijo"]);
	await expect(form(page).getByRole("button", { name: "Produtos: 1 selecionado" })).toBeVisible();
	await form(page).getByRole("button", { name: "Categorias:" }).press("Enter");
	await pick(page, "Categorias", ["Doces"]);
	await form(page).getByRole("button", { name: "Unidades: Todas as unidades" }).press("Enter");
	await pick(page, "Unidades", ["Padaria Aurora Praia"]);
	await form(page).getByLabel("Começa em").fill("01/06/2027 08:00");
	await form(page).getByLabel("Termina em").fill("30/06/2027 22:00");
	await press(create);

	await toast(page, "Desconto criado.");
	await expect(row(page, "Festa junina")).toContainText("1 produto · 1 categoria");
	await expect(row(page, "Festa junina")).toContainText("Padaria Aurora Praia");
	expect(app.api.callsTo("POST /discounts").map(call => call.body)).toEqual([
		{
			categoryIds: ["sweets"],
			endsAt: new Date(2027, 5, 30, 22).toISOString(),
			kind: "fake",
			name: "Festa junina",
			productIds: ["bread"],
			startsAt: new Date(2027, 5, 1, 8).toISOString(),
			tagIds: [],
			type: "fixed",
			unitIds: [app.unitId("praia")],
			value: 350,
		},
	]);
	await expect(form(page).getByLabel("Nome")).toHaveValue("");
});

test("only a name, a target and a value below 100% can be sent", async ({ page }) => {
	const app = await open(page);
	await app.goto(path);
	const create = form(page).getByRole("button", { name: "Criar desconto" });
	await form(page).getByLabel("Nome").fill("Tudo");
	await form(page).getByRole("button", { name: "Etiquetas:" }).press("Enter");
	await pick(page, "Etiquetas", ["Vegano"]);
	const value = form(page).getByLabel("Valor do desconto");
	await value.fill("100");
	await expect(create).toBeDisabled();
	await value.fill("99");
	await expect(create).toBeEnabled();
	await value.fill("0");
	await expect(create).toBeDisabled();
	await value.fill("99");
	await form(page).getByLabel("Termina em").fill("31/02/2027 10:00");
	await press(create);
	await toast(page, "Informe uma data e hora válida.");
	expect(app.api.callsTo("POST /discounts")).toHaveLength(0);

	await form(page).getByLabel("Termina em").fill("");
	app.api.fail("POST /discounts", 500, { times: 1 });
	await press(create);
	await toast(page, "Não foi possível criar o desconto.");
	await expect(form(page).getByLabel("Nome")).toHaveValue("Tudo");
	await expect(value).toHaveValue("99%");
	await press(create);
	await expect(row(page, "Tudo")).toContainText("99%");
});

test("the target picker searches, selects everything and discards", async ({ page }) => {
	const app = await open(page);
	await app.goto(path);
	const trigger = form(page).getByRole("button", { name: "Produtos:" });
	const picker = page.getByRole("dialog", { exact: true, name: "Produtos" });
	await closesEveryWay(page, { cancel: "Descartar", open: trigger, title: "Produtos" });

	await trigger.press("Enter");
	await picker.getByPlaceholder("Buscar produto por nome").fill("queijo");
	await expect(picker.getByLabel("Bolo de rolo")).toBeHidden();
	await expect(picker.getByLabel("Pão de queijo")).toBeVisible();
	await picker.getByPlaceholder("Buscar produto por nome").fill("pizza");
	await expect(picker.getByText("Nada encontrado.")).toBeVisible();
	await picker.getByLabel("Todos os produtos").press("Space");
	await expect(picker.getByText("2 selecionados")).toBeVisible();
	await picker.getByRole("button", { name: "Descartar" }).press("Enter");
	await expect(trigger).toContainText("Nenhum produto");

	await trigger.press("Enter");
	await expect(picker.getByText("0 selecionado")).toBeVisible();
	await picker.getByLabel("Todos os produtos").press("Space");
	await picker.getByRole("button", { name: "Confirmar" }).press("Enter");
	await expect(trigger).toContainText("Todos os produtos");
});

test("a discount is edited; a failure keeps the editor, and closing discards", async ({ page }) => {
	const app = await open(page);
	await app.goto(path);
	const edit = row(page, "Semana do bolo").getByRole("button", { name: "Editar" });
	await closesEveryWay(page, { cancel: "Descartar", open: edit, title: "Editar" });

	await edit.press("Enter");
	await editor(page).getByLabel("Valor do desconto").fill("70");
	await editor(page).getByRole("button", { name: "Descartar" }).press("Enter");
	await expect(editor(page)).toBeHidden();
	await edit.press("Enter");
	await expect(editor(page).getByLabel("Valor do desconto")).toHaveValue("20%");

	app.api.fail("PATCH /discounts/{discountId}", 500, { times: 1 });
	await editor(page).getByLabel("Valor do desconto").fill("35");
	await editor(page).getByRole("button", { name: "Etiquetas:" }).press("Enter");
	await pick(page, "Etiquetas", ["Vegano"]);
	const save = editor(page).getByRole("button", { name: "Salvar" });
	await press(save);
	await toast(page, "Não foi possível salvar o desconto.");
	await expect(editor(page).getByLabel("Valor do desconto")).toHaveValue("35%");
	await press(save);
	await toast(page, "Desconto atualizado.");
	await expect(editor(page)).toBeHidden();
	await expect(row(page, "Semana do bolo")).toContainText("35%");
	await expect(row(page, "Semana do bolo")).toContainText("1 produto · 1 etiqueta");
});

test("a discount is turned off and on, and deleted after confirming", async ({ page }) => {
	const app = await open(page);
	await app.goto(path);
	const target = row(page, "Semana do bolo");
	await target.getByRole("button", { name: "Desativar" }).press("Enter");
	await toast(page, "Desconto desativado.");
	await expect(target).toContainText("Inativo");
	await target.getByRole("button", { name: "Ativar" }).press("Enter");
	await toast(page, "Desconto ativado.");
	await expect(target).not.toContainText("Inativo");

	const recover = app.api.fail("DELETE /discounts/{discountId}", 500);
	await target.getByRole("button", { name: "Excluir" }).press("Enter");
	await expect(page.getByText("Excluir desconto Semana do bolo?")).toBeVisible();
	expect(app.api.callsTo("DELETE /discounts/{discountId}")).toHaveLength(0);
	await target.getByRole("button", { name: "Excluir" }).press("Enter");
	await dismissAlert(page, "Não foi possível excluir o desconto.");
	await expect(target).toBeVisible();
	recover();
	await confirmTwice(target, "Excluir");
	await toast(page, "Desconto excluído.");
	await expect(page.getByText("Nenhum desconto ainda.")).toBeVisible();
});

test("a manager only sees the discounts of the assigned unit", async ({ page }) => {
	const app = await open(page, { assignedUnits: ["praia"], role: "manager", units: ["centro", "praia"] });
	app.api.state(discounts).discounts = [
		makeDiscount({ id: "a", name: "Só centro", unitIds: [app.unitId("centro")] }),
		makeDiscount({ id: "b", name: "Só praia", unitIds: [app.unitId("praia")] }),
	];
	await app.goto(path);
	await expect(row(page, "Só praia")).toBeVisible();
	await expect(row(page, "Só centro")).toBeHidden();
});

test("attendants are sent to the orders", async ({ page }) => {
	const app = await open(page, { role: "attendant" });
	silencePanelHome(app);
	await app.goto(path);
	await expect(page).toHaveURL(/\/admin\/orders/);
	expect(app.api.callsTo("GET /discounts")).toHaveLength(0);
});
