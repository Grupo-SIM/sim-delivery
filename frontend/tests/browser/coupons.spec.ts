import type { Page } from "@playwright/test";
import coupons, { makeCoupon } from "./support/api/domains/coupons";
import { expect, openApp, test } from "./support/app";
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

covers({ screens: ["/admin/coupons"] });

const path = "/admin/coupons";
const row = (page: Page, code: string) => page.getByRole("row", { name: new RegExp(code) });
const form = (page: Page) =>
	page.locator("form").filter({ has: page.getByRole("button", { name: "Criar cupom" }) });
const editor = (page: Page) => page.getByRole("dialog", { name: "Editar" });

test("each coupon shows its discount, its unit and its validity", async ({ page }) => {
	const app = await openApp(page, { role: "owner", units: ["centro", "praia"] });
	const expiresAt = new Date(2027, 0, 31, 23, 59);
	app.api.state(coupons).coupons = [
		makeCoupon({ code: "DEZ", id: "a" }),
		makeCoupon({
			code: "CINCO",
			expiresAt: expiresAt.toISOString(),
			id: "b",
			type: "fixed",
			unitId: app.unitId("praia"),
			value: 550,
		}),
	];
	await app.goto(path);
	await expect(row(page, "DEZ").getByRole("cell")).toContainText([
		"DEZ",
		"Percentual",
		"10%",
		"Todas as unidades",
		"Sem validade",
		"Editar",
	]);
	await expect(row(page, "CINCO").getByRole("cell")).toContainText([
		"CINCO",
		"Valor fixo",
		"R$ 5,50",
		"Padaria Aurora Praia",
		"31/01/2027, 23:59:00",
		"Editar",
	]);
});

test("inactive coupons come last", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.state(coupons).coupons = [
		makeCoupon({ active: false, code: "PARADO", createdAt: "2026-03-01T12:00:00.000Z", id: "a" }),
		makeCoupon({ code: "ANTIGO", createdAt: "2026-01-01T12:00:00.000Z", id: "b" }),
		makeCoupon({ code: "NOVO", createdAt: "2026-02-01T12:00:00.000Z", id: "c" }),
	];
	await app.goto(path);
	const codes = page.locator("tbody tr td:first-child");
	await expect(codes).toContainText(["NOVO", "ANTIGO", "PARADO"]);
	await row(page, "NOVO").getByRole("button", { name: "Desativar" }).press("Enter");
	await toast(page, "Cupom desativado");
	await expect(codes).toContainText(["ANTIGO", "PARADO", "NOVO"]);
});

test("the search keeps only the matching codes and tells when none is left", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.state(coupons).coupons = [
		makeCoupon({ code: "NATAL", id: "a" }),
		makeCoupon({ code: "PASCOA", id: "b" }),
	];
	await app.goto(path);
	await page.getByLabel("Buscar cupons").fill("nat");
	await expect(row(page, "PASCOA")).toBeHidden();
	await expect(row(page, "NATAL")).toBeVisible();
	await page.getByLabel("Buscar cupons").fill("verão");
	await expect(page.getByText("Nenhum cupom ainda.")).toBeVisible();
});

test("without coupons the screen says so", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.state(coupons).coupons = [];
	await app.goto(path);
	await expect(page.getByText("Nenhum cupom ainda.")).toBeVisible();
});

test("shows the loading state and the failure of the API", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await loadsAndFails(app, { error: "Não foi possível carregar os cupons.", key: "GET /coupons", path });
	await page.reload();
	await expect(row(page, "BEMVINDO10")).toBeVisible();
});

test("a complete coupon is created and the form starts over", async ({ page }) => {
	const app = await openApp(page, { role: "owner", units: ["centro", "praia"] });
	await app.goto(path);
	const create = form(page).getByRole("button", { name: "Criar cupom" });
	await expect(create).toBeDisabled();
	await form(page).getByLabel("Código").fill("natal25");
	await expect(create).toBeDisabled();
	await choose(form(page).getByLabel("Tipo de desconto"), "Valor fixo");
	await form(page).getByLabel("Valor do desconto").fill("1500");
	await expect(form(page).getByLabel("Valor do desconto")).toHaveValue("R$ 15,00");
	await choose(form(page).getByLabel("Unidade"), "Padaria Aurora Praia");
	await form(page).getByLabel("Pedido mínimo").fill("5000");
	await form(page).getByLabel("Limite de usos").fill("100");
	await form(page).getByLabel("Validade").fill("24/12/2027 20:30");
	await press(create);

	await expect(row(page, "NATAL25")).toContainText("R$ 15,00");
	await expect(row(page, "NATAL25")).toContainText("Padaria Aurora Praia");
	expect(app.api.callsTo("POST /coupons").map(call => call.body)).toEqual([
		{
			categoryIds: [],
			code: "NATAL25",
			expiresAt: new Date(2027, 11, 24, 20, 30).toISOString(),
			maxUses: 100,
			maxUsesPerCustomer: null,
			minOrderCents: 5000,
			productIds: [],
			type: "fixed",
			unitId: app.unitId("praia"),
			value: 1500,
		},
	]);
	await expect(form(page).getByLabel("Código")).toHaveValue("");
	await expect(create).toBeDisabled();
});

test("a coupon limits uses per customer and scopes by category or product", async ({ page }) => {
	const app = await openApp(page, { role: "owner", units: ["centro"] });
	await app.goto(path);
	const create = form(page).getByRole("button", { name: "Criar cupom" });
	await form(page).getByLabel("Código").fill("ESCOPO");
	await form(page).getByLabel("Valor do desconto").fill("10");
	await form(page).getByLabel("Limite por cliente").fill("2");
	await form(page).getByRole("button", { name: "Categorias: Todas as categorias" }).click();
	const categories = page.getByRole("dialog", { name: "Categorias" });
	await categories.getByLabel("Doces").check();
	await categories.getByRole("button", { name: "Confirmar" }).click();
	await form(page).getByRole("button", { name: "Produtos: Todos os produtos" }).click();
	const products = page.getByRole("dialog", { name: "Produtos" });
	await products.getByLabel("Bolo de rolo").check();
	await products.getByRole("button", { name: "Confirmar" }).click();
	await press(create);
	await expect(row(page, "ESCOPO")).toContainText("Máx. 2 por cliente");
	await expect(row(page, "ESCOPO")).toContainText("Escopo: Doces, Bolo de rolo");
	expect(app.api.callsTo("POST /coupons").map(call => call.body)).toEqual([
		{
			categoryIds: ["doces"],
			code: "ESCOPO",
			expiresAt: null,
			maxUses: null,
			maxUsesPerCustomer: 2,
			minOrderCents: 0,
			productIds: ["bolo"],
			type: "percent",
			unitId: null,
			value: 10,
		},
	]);

	await row(page, "ESCOPO").getByRole("button", { name: "Editar" }).press("Enter");
	await expect(editor(page).getByLabel("Limite por cliente")).toHaveValue("2");
	await editor(page).getByLabel("Limite por cliente").fill("5");
	await editor(page).getByRole("button", { name: "Salvar" }).click();
	await toast(page, "Cupom atualizado.");
	expect(app.api.callsTo("PATCH /coupons/{couponId}").at(-1)?.body).toMatchObject({
		categoryIds: ["doces"],
		maxUsesPerCustomer: 5,
		productIds: ["bolo"],
	});
});

test("an impossible date is refused without sending, and a refusal keeps what was typed", async ({
	page,
}) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(path);
	const create = form(page).getByRole("button", { name: "Criar cupom" });
	await form(page).getByLabel("Código").fill("BEMVINDO10");
	await form(page).getByLabel("Valor do desconto").fill("15");
	await form(page).getByLabel("Validade").fill("31/02/2027 10:00");
	await press(create);
	await expect(form(page).getByText("Informe uma data e hora de validade válida.")).toBeVisible();
	expect(app.api.callsTo("POST /coupons")).toHaveLength(0);

	await form(page).getByLabel("Validade").fill("");
	await press(create);
	await expect(form(page).getByText("Não foi possível criar o cupom.")).toBeVisible();
	await expect(form(page).getByLabel("Código")).toHaveValue("BEMVINDO10");
	await expect(form(page).getByLabel("Valor do desconto")).toHaveValue("15%");

	await form(page).getByLabel("Código").fill("OUTRO");
	await press(create);
	await expect(row(page, "OUTRO")).toContainText("15%");
	await expect(form(page).getByText("Não foi possível criar o cupom.")).toBeHidden();
});

test("a coupon is edited, and a failure keeps the editor open with the changes", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(path);
	const recover = app.api.fail("PATCH /coupons/{couponId}", 500);
	await row(page, "BEMVINDO10").getByRole("button", { name: "Editar" }).press("Enter");
	const save = editor(page).getByRole("button", { name: "Salvar" });
	await editor(page).getByLabel("Valor do desconto").fill("0");
	await expect(save).toBeDisabled();
	await editor(page).getByLabel("Valor do desconto").fill("25");
	await editor(page).getByLabel("Código").fill("volte25");
	await press(save);
	await toast(page, "Não foi possível salvar o cupom.");
	await expect(editor(page).getByLabel("Código")).toHaveValue("VOLTE25");

	recover();
	await press(save);
	await toast(page, "Cupom atualizado.");
	await expect(editor(page)).toBeHidden();
	await expect(row(page, "VOLTE25")).toContainText("25%");
	await expect(row(page, "BEMVINDO10")).toBeHidden();
});

test("closing the editor any way discards the changes", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(path);
	const open = row(page, "BEMVINDO10").getByRole("button", { name: "Editar" });
	await closesEveryWay(page, { cancel: "Cancelar", open, title: "Editar" });
	await open.press("Enter");
	await editor(page).getByLabel("Valor do desconto").fill("90");
	await editor(page).getByRole("button", { name: "Cancelar" }).press("Enter");
	await expect(editor(page)).toBeHidden();
	await open.press("Enter");
	await expect(editor(page).getByLabel("Valor do desconto")).toHaveValue("10%");
	expect(app.api.callsTo("PATCH /coupons/{couponId}")).toHaveLength(0);
});

test("a coupon is only deleted after confirming, and stays when the API refuses", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(path);
	const target = row(page, "BEMVINDO10");
	await target.getByRole("button", { name: "Excluir" }).press("Enter");
	await expect(page.getByText("Excluir cupom BEMVINDO10?")).toBeVisible();
	expect(app.api.callsTo("DELETE /coupons/{couponId}")).toHaveLength(0);
	// Not confirmed in three seconds, the button goes back to asking.
	await expect(page.getByText("Excluir cupom BEMVINDO10?")).toBeHidden();

	const recover = app.api.fail("DELETE /coupons/{couponId}", 500);
	await confirmTwice(target, "Excluir");
	await dismissAlert(page, "Não foi possível excluir o cupom.");
	await expect(target).toBeVisible();
	recover();
	await confirmTwice(target, "Excluir");
	await toast(page, "Cupom excluído.");
	await expect(page.getByText("Nenhum cupom ainda.")).toBeVisible();
});

test("a manager creates coupons for the assigned unit", async ({ page }) => {
	const app = await openApp(page, { assignedUnits: ["praia"], role: "manager", units: ["centro", "praia"] });
	await app.goto(path);
	await expect(form(page).getByLabel("Unidade")).toContainText("Padaria Aurora Praia");
	await form(page).getByLabel("Código").fill("PRAIA5");
	await form(page).getByLabel("Valor do desconto").fill("5");
	await form(page).getByRole("button", { name: "Criar cupom" }).press("Enter");
	await expect(row(page, "PRAIA5")).toContainText("Padaria Aurora Praia");
	expect(app.api.callsTo("POST /coupons")[0]!.body.unitId).toBe(app.unitId("praia"));
});

test("attendants are sent to the orders", async ({ page }) => {
	const app = await openApp(page, { role: "attendant" });
	silencePanelHome(app);
	await app.goto(path);
	await expect(page).toHaveURL(/\/admin\/orders/);
	expect(app.api.callsTo("GET /coupons")).toHaveLength(0);
});
