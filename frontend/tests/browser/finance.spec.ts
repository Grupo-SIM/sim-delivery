import branding from "./support/api/domains/branding";
import reports from "./support/api/domains/reports";
import { type App, expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import { choose, press } from "./support/operation";

covers({ screens: ["/admin/finance"] });

/** A number of the report, by its label inside its part of the page. */
const stat = ({ page }: App, label: string) =>
	page
		.getByRole("main")
		.locator("p")
		.filter({ hasText: new RegExp(`^${label}$`) })
		.locator("..");
const part = ({ page }: App, title: string) =>
	page
		.locator("section")
		.filter({ has: page.getByRole("heading", { exact: true, name: title }) })
		.last();

test("the report shows the result, where it came from and what was lost", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto("/admin/finance");
	for (const [label, value] of [
		["Faturamento", "R$ 340,00"],
		["Receita líquida", "R$ 300,00+12.5% vs. período anterior"],
		["Frete", "R$ 35,00"],
		["Coprodução", "R$ 11,00"],
		["Ticket médio", "R$ 30,00-2.0% vs. período anterior"],
		["Lucro bruto", "R$ 120,00Sobre 80% da receita com custo cadastrado"],
		["Margem bruta", "60.0%"],
		// Cashback stays out in a company that does not use it.
		["Descontos", "R$ 6,00"],
		["Receita sem custo conhecido", "R$ 50,00"],
	] as const)
		await expect(stat(app, label).first()).toContainText(value);
	await expect(part(app, "Receita por forma de pagamento")).toContainText("PIX8R$ 250,00");
	await expect(part(app, "Receita por forma de pagamento")).toContainText("Não informado2R$ 50,00");
	await expect(part(app, "Receita por modalidade de entrega")).toContainText("Retirada7R$ 210,00");
	await expect(part(app, "Receita por produto")).toContainText("Bolo de rolo10R$ 200,00100.0%");
	await expect(part(app, "Cancelamentos")).toContainText("9.1%+1.5 p.p. vs. período anterior");
	await expect(part(app, "Cancelamentos por etapa")).toContainText("Em preparo1 · R$ 30,00");
	await expect(part(app, "Abandono no pagamento")).toContainText("R$ 80,00");
	await expect(part(app, "Clientes")).toContainText("33.3%");
	await expect(part(app, "Descontos e cupons")).toContainText("BEMVINDO102R$ 6,00");
	await expect(part(app, "Descontos e cupons")).not.toContainText("Cashback");
	await expect(part(app, "Operação")).toContainText("19 min");
	await expect(part(app, "Comparativo por unidade")).toContainText(
		`${app.company.unit}10R$ 300,00R$ 30,00Sem custo conhecido9.1%`,
	);
});

test("the team report opens the orders of each courier and cook", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto("/admin/finance");
	const team = part(app, "Desempenho por funcionário");
	await expect(team.getByRole("row", { name: /Carlos Entrega/ })).toContainText("R$ 15,00");
	await press(team.getByRole("button", { name: "Expandir" }));
	await expect(team.getByRole("row", { name: /^#42/ })).toContainText("Boa Vista");
	await press(team.getByRole("button", { name: "Minimizar" }));
	await expect(team.getByRole("row", { name: /^#42/ })).toBeHidden();
	await press(team.getByRole("tab", { name: "Cozinheiros" }));
	await expect(team.getByRole("row", { name: /Clara Cozinha/ })).toContainText("15 minutos");
	await expect(team.getByRole("columnheader", { name: "Frete a pagar" })).toBeHidden();
	await expect(team).not.toContainText("Carlos Entrega");
});

test("the period starts at the last withdrawal and applies to the whole report", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto("/admin/finance");
	await expect(stat(app, "Faturamento")).toContainText("R$ 340,00");
	const last = (key: string) => Object.fromEntries(app.api.callsTo(key).at(-1)!.query);
	expect(last("GET /reports/financial")).toEqual({ period: "sinceLastWithdrawal" });
	const period = page.locator("button[aria-haspopup=dialog]");
	await expect(period).toContainText("Desde o último saque");
	for (const [label, value, groupBy] of [
		["Hoje", "today", "hourOfDay"],
		["Últimos 7 dias", "week", "dayOfWeek"],
		["Este mês", "month", "dayOfMonth"],
		["Semestre atual", "semester", "month"],
		["Este ano", "year", "quarter"],
	] as const) {
		await press(period);
		await choose(app, "Período", label);
		await expect.poll(() => last("GET /reports/financial")).toEqual({ groupBy, period: value });
	}
	for (const key of ["GET /reports/business", "GET /reports/product-profitability"])
		await expect.poll(() => last(key)).toEqual({ period: "year" });
	const download = page.waitForEvent("download");
	await press(page.getByRole("button", { name: "Exportar planilha" }));
	expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);
	expect(last("GET /reports/export").period).toBe("year");
	await expect(page.getByText("Planilha baixada.")).toBeVisible();
});

test("a spreadsheet that fails is told", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.fail("GET /reports/export", 400);
	await app.goto("/admin/finance");
	await press(page.getByRole("button", { name: "Exportar planilha" }));
	await expect(page.getByText("Não foi possível gerar a planilha.")).toBeVisible();
});

test("loading shows no numbers, and a report that fails has none either", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const release = app.api.hold("GET /reports/financial");
	await app.goto("/admin/finance");
	await expect(stat(app, "Faturamento")).toBeVisible();
	await expect(stat(app, "Faturamento")).not.toContainText("R$");
	app.api.fail("GET /reports/financial", 500);
	release();
	await expect(page.getByText("Não foi possível carregar os relatórios.")).toBeVisible({ timeout: 15_000 });
	await expect(page.getByText("Faturamento")).toBeHidden();
});

test("the parts of customers, operation and team say when they fail, instead of showing zeros", async ({
	page,
}) => {
	const app = await openApp(page, { role: "owner" });
	app.api.fail("GET /reports/business", 500);
	app.api.fail("GET /reports/product-profitability", 500);
	await app.goto("/admin/finance");
	await expect(page.getByText("Não foi possível carregar os relatórios.")).toBeVisible({ timeout: 15_000 });
	await expect(page.getByText("Não foi possível carregar a receita por produto.")).toBeVisible();
	await expect(stat(app, "Faturamento")).toContainText("R$ 340,00");
	await expect(page.getByText("Taxa de pedidos com problema")).toBeHidden();
	await expect(page.getByText("Nenhum pedido neste período.")).toHaveCount(0);
});

test("a period without sales says so, and cashback appears in a company that uses it", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.state(branding).branding.loyaltyEnabled = true;
	const state = app.api.state(reports);
	state.products = [];
	state.financial.distribution = { delivery: [], payment: [] };
	state.financial.cancellation.byStage = [];
	Object.assign(state.financial.summary, {
		grossMarginPercent: null,
		knownItemNetRevenueCents: 0,
		unknownCostRevenueCents: 0,
	});
	Object.assign(state.business, { cooks: [], couriers: [], units: [] });
	await app.goto("/admin/finance");
	await expect(stat(app, "Lucro bruto")).toContainText("—Nenhum item com custo cadastrado");
	await expect(stat(app, "Descontos e cashback")).toContainText("R$ 10,00");
	await expect(page.getByText("Sem dados no período.")).toHaveCount(3);
	await expect(page.getByText("Nenhum cancelamento no período.")).toBeVisible();
	await expect(part(app, "Descontos e cupons")).toContainText("Cashback resgatadoR$ 4,00");
});

test("a manager reads the report but not the withdrawals", async ({ page }) => {
	const app = await openApp(page, { role: "manager" });
	await app.goto("/admin/finance");
	await expect(stat(app, "Faturamento")).toContainText("R$ 340,00");
	await expect(page.getByRole("link", { exact: true, name: "Saques" })).toBeHidden();
	await expect
		.poll(() => app.api.callsTo("GET /reports/financial").at(-1)!.query.get("unitId"))
		.toBe(app.unitId());
	await page.getByRole("link", { name: "Lucro por produto" }).press("Enter");
	await expect(page).toHaveURL(/\/admin\/finance\/products\/?$/);
});

test("an attendant is sent back to the orders", async ({ page }) => {
	const app = await openApp(page, { role: "attendant" });
	for (const path of ["/admin/finance", "/admin/finance/products", "/admin/finance/withdrawals"]) {
		await app.goto(path);
		await expect(page).toHaveURL(/\/admin\/orders\/?$/);
	}
	expect(app.api.calls.filter(call => /^\/(reports|finance)/.test(call.path))).toEqual([]);
});
