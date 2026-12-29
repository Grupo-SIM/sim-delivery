import reports, { makeProductProfit } from "./support/api/domains/reports";
import { type App, expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import { choose, closesEveryWay, press } from "./support/operation";

covers({ modals: ["ProductCostBreakdownModal"], screens: ["/admin/finance/products"] });

const names = ({ page }: App) => page.locator("tbody tr td:first-child");

test("products are sorted, searched and explained", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.state(reports).products = [
		makeProductProfit({
			grossMarginPercent: null,
			hasRecipe: false,
			ingredients: [],
			priceCents: null,
			productId: "b",
			productName: "Café",
			theoreticalMarginPercent: null,
			totalQuantity: 40,
			totalRevenue: 8000,
		}),
		makeProductProfit(),
		makeProductProfit({
			grossMarginPercent: 20,
			productId: "c",
			productName: "Pão",
			totalQuantity: 25,
			totalRevenue: 9000,
		}),
	];
	await app.goto("/admin/finance/products");
	await expect(names(app)).toHaveText(["Bolo de rolo", "Pão", "Café"]);
	await press(page.getByRole("button", { name: /^Qtd vendida/ }));
	await expect(names(app)).toHaveText(["Café", "Pão", "Bolo de rolo"]);
	await press(page.getByRole("button", { name: /^Qtd vendida/ }));
	await expect(names(app)).toHaveText(["Bolo de rolo", "Pão", "Café"]);
	// A product without a known margin is always the last.
	await press(page.getByRole("button", { name: /^Margem realizada/ }));
	await expect(names(app)).toHaveText(["Bolo de rolo", "Pão", "Café"]);
	await press(page.getByRole("button", { name: /^Margem realizada/ }));
	await expect(names(app)).toHaveText(["Pão", "Bolo de rolo", "Café"]);

	const cake = page.getByRole("row", { name: /Bolo de rolo/ });
	await expect(cake).toContainText("R$ 200,0060.0%55.0%");
	const open = () => press(cake.getByRole("button", { name: "Ver composição de custo" }));
	await closesEveryWay(app, "Bolo de rolo", open, "Fechar");
	await open();
	const breakdown = page.getByRole("dialog", { name: "Bolo de rolo" });
	await expect(breakdown).toContainText("Preço vigenteR$ 20,00");
	await expect(breakdown.getByRole("row", { name: /Goiabada/ })).toContainText("0.2 kgR$ 6,0075.0%");
	await page.keyboard.press("Escape");
	await expect(breakdown).toBeHidden();

	const coffee = page.getByRole("row", { name: /Café/ });
	await expect(coffee).toContainText("Sem custo conhecidoSem ficha técnica");
	await press(coffee.getByRole("button", { name: "Ver composição de custo" }));
	await expect(page.getByRole("dialog", { name: "Café" })).toContainText(
		"Configure a ficha técnica deste produto",
	);
	await page.goBack();

	await page.getByRole("main").getByRole("textbox").fill("pão");
	await expect(names(app)).toHaveText(["Pão"]);
	await page.getByRole("main").getByRole("textbox").fill("nada");
	await expect(page.getByText("Nenhum pedido neste período.")).toBeVisible();
});

test("loading, failure and another period", async ({ page }) => {
	const app = await openApp(page, { role: "manager" });
	const key = "GET /reports/product-profitability";
	const release = app.api.hold(key);
	await app.goto("/admin/finance/products");
	await expect(page.getByRole("heading", { name: "Lucro por produto" })).toBeVisible();
	await expect(page.getByRole("table")).toBeHidden();
	release();
	await expect(names(app)).toHaveText(["Bolo de rolo"]);
	await press(page.locator("button[aria-haspopup=dialog]"));
	await choose(app, "Período", "Ontem");
	await expect
		.poll(() => Object.fromEntries(app.api.callsTo(key).at(-1)!.query))
		.toEqual({ period: "yesterday", unitId: app.unitId() });
	app.api.fail(key, 500);
	await page.reload();
	await expect(page.getByText("Não foi possível carregar os relatórios.")).toBeVisible({ timeout: 15_000 });
});
