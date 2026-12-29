import orders, { makeOrder } from "./support/api/domains/orders";
import reports from "./support/api/domains/reports";
import { type App, expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import { choose, press } from "./support/operation";

covers({ screens: ["/admin"] });

const REPORTS = [
	"GET /reports/summary",
	"GET /reports/best-sellers",
	"GET /reports/dashboard-analytics",
] as const;
const stat = ({ page }: App, label: string) =>
	page
		.getByRole("main")
		.locator("p")
		.filter({ hasText: new RegExp(`^${label}$`) })
		.locator("..");

test("the numbers, the best sellers and the latest orders", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.state(orders).orders = Array.from({ length: 11 }, (_, index) =>
		makeOrder(app.company, {
			customerName: `Cliente ${index + 1}.`,
			displayNumber: index,
			id: `order-${index}`,
		}),
	);
	await app.goto("/admin");
	await expect(stat(app, "Faturamento")).toContainText("R$ 300,00");
	await expect(stat(app, "Pedidos")).toContainText("10");
	await expect(stat(app, "Ticket médio")).toContainText("R$ 30,00");
	await expect(stat(app, "Margem bruta")).toContainText("60,5%");
	await expect(page.getByRole("row", { name: /Bolo de rolo/ })).toContainText("R$ 200,00");
	await expect(page.getByRole("row", { name: /Boa Vista/ })).toContainText("R$ 110,00");
	await expect(page.getByRole("img", { name: "Pedidos por período" })).toContainText("0102");
	await expect(page.getByText("Cliente 10.")).toBeVisible();
	await expect(page.getByText("Cliente 11.")).toBeHidden();
	await page.getByRole("link", { name: /Ver todos/ }).press("Enter");
	await expect(page).toHaveURL(/\/admin\/orders\/?$/);
});

test("period and unit apply to every number and to the spreadsheet", async ({ page, isMobile }) => {
	const app = await openApp(page, { role: "owner", units: ["centro", "praia"] });
	await app.goto("/admin");
	await expect(stat(app, "Faturamento")).toBeVisible();
	const last = (key: string) => Object.fromEntries(app.api.callsTo(key).at(-1)!.query);
	expect(last("GET /reports/summary")).toEqual({ period: "month" });

	if (isMobile) await press(page.getByRole("button", { name: "Abrir menu" }));
	await choose(app, "Unidade selecionada", `${app.company.name} Praia`);
	if (isMobile) await press(page.getByRole("button", { name: "Fechar menu" }));
	await press(page.locator("button[aria-haspopup=dialog]"));
	await choose(app, "Período", "Mês passado");
	const expected = { period: "lastMonth", unitId: app.unitId("praia") };
	for (const key of REPORTS) await expect.poll(() => last(key)).toEqual(expected);
	await choose(app, "Agrupar por", "Dias da semana");
	await expect
		.poll(() => last("GET /reports/dashboard-analytics"))
		.toEqual({ ...expected, groupBy: "dayOfWeek" });

	await press(page.locator("button[aria-haspopup=dialog]"));
	const calendar = page.getByRole("dialog");
	await press(calendar.getByRole("button", { exact: true, name: "10" }));
	await press(calendar.getByRole("button", { exact: true, name: "12" }));
	await expect.poll(() => last("GET /reports/summary").startDate).toMatch(/-10$/);
	const range = last("GET /reports/summary");
	expect(range).toEqual({
		endDate: expect.stringMatching(/-12$/),
		startDate: expect.stringMatching(/-10$/),
		unitId: app.unitId("praia"),
	});

	const download = page.waitForEvent("download");
	await press(page.getByRole("button", { name: "Exportar planilha" }));
	expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);
	await expect(page.getByText("Planilha baixada.")).toBeVisible();
	const { timezone, ...sent } = last("GET /reports/export");
	expect(sent).toEqual(range);
	expect(timezone).toBeTruthy();

	app.api.fail("GET /reports/export", 400);
	await press(page.getByRole("button", { name: "Exportar planilha" }));
	await expect(page.getByText("Não foi possível gerar a planilha.")).toBeVisible();
});

test("a store without sales or known costs", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.state(orders).orders = [];
	Object.assign(app.api.state(reports), {
		analytics: { deliveryRadiusPerformance: [], groupBy: "dayOfMonth", ordersByPeriod: [] },
		bestSellers: [],
		summary: { averageOrderValue: 0, grossMarginPercent: null, orderCount: 0, totalRevenue: 0 },
	});
	await app.goto("/admin");
	await expect(stat(app, "Margem bruta")).toContainText("Sem custo conhecido");
	for (const text of [
		"Nenhum pedido com entrega neste período.",
		"Nenhum pedido neste período.",
		"Nenhum pedido ainda.",
	])
		await expect(page.getByText(text)).toBeVisible();
});

test("loading shows no numbers, and each part that fails says so", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const releases = REPORTS.map(key => app.api.hold(key));
	for (const key of REPORTS) app.api.fail(key, 500);
	await app.goto("/admin");
	await expect(page.getByRole("heading", { name: "Pedidos recentes" })).toBeVisible();
	await expect(page.getByText("Faturamento")).toBeHidden();
	for (const release of releases) release();
	await expect(page.getByText("Não foi possível carregar os relatórios.")).toHaveCount(4, {
		timeout: 15_000,
	});
	// The orders come from elsewhere and are still there.
	await expect(page.getByRole("cell", { name: "Maria Silva" })).toBeVisible();
});

for (const role of ["attendant", "kitchen", "courier"] as const)
	test(`the dashboard is closed to: ${role}`, async ({ page }) => {
		const app = await openApp(page, { role });
		await app.goto("/admin");
		await expect(page).toHaveURL(/\/admin\/orders\/?$/);
		await expect(page.getByRole("heading", { exact: true, name: "Pedidos" })).toBeVisible();
		await expect(page.getByRole("link", { name: "Dashboard" })).toHaveCount(0);
		expect(app.api.calls.filter(call => call.path.startsWith("/reports"))).toEqual([]);
	});
