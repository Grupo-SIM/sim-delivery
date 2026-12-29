import type { Page } from "@playwright/test";
import platformFees, { makeFee } from "./support/api/domains/platform-fees";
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

covers({ modals: ["FeeEditModal"], screens: ["/admin/platform/fees"] });

const path = "/admin/platform/fees";
const row = (page: Page, name: string) => page.getByRole("row", { name: new RegExp(name) });
const form = (page: Page) => page.locator("main form").first();

test("each fee shows where it applies, its amount and how it appears", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	app.api.state(platformFees).fees = [
		makeFee(),
		makeFee({
			applicationScope: "order",
			fixedValue: 150,
			id: "order-fee",
			name: "Taxa do pedido",
			percentageValue: 0,
		}),
		makeFee({ displayMode: "embedded", fixedValue: 100, id: "both", name: "Embalagem" }),
	];
	await app.goto(path);
	await expect(row(page, "Taxa de serviço")).toContainText("Por produto4,00%Checkout");
	await expect(row(page, "Taxa do pedido")).toContainText(/Por pedidoR\$\s1,50Checkout/);
	await expect(row(page, "Embalagem")).toContainText(/4,00% \+ R\$\s1,00Embutida/);
});

test("without fees the screen says so", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	app.api.state(platformFees).fees = [];
	await app.goto(path);
	await expect(page.getByText("Nenhuma taxa cadastrada")).toBeVisible();
});

test("shows the loading state and the failure of the API", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	await loadsAndFails(app, { error: "Erro ao carregar taxas", key: "GET /platform-fees", path });
});

test("a fee is created with a percentage, a fixed value or both", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	await app.goto(path);
	const save = form(page).getByRole("button", { name: "Salvar" });
	await form(page).getByLabel("Nome").fill("Conveniência");
	await expect(save).toBeDisabled();
	await form(page).getByLabel("Percentual").fill("2,5");
	await form(page).getByLabel("Valor fixo").fill("0,75");
	await choose(form(page).getByLabel("Exibição"), "Explícita no produto");
	const recover = app.api.fail("POST /platform-fees", 500);
	await press(save);
	await dismissAlert(page, "Não foi possível criar a taxa. Verifique nome e valor.");
	await expect(form(page).getByLabel("Nome")).toHaveValue("Conveniência");
	await expect(form(page).getByLabel("Percentual")).toHaveValue("2,5%");
	recover();
	await press(save);
	await toast(page, "Taxa criada.");
	await expect(row(page, "Conveniência")).toContainText(/2,50% \+ R\$\s0,75Explícita/);
	await expect(form(page).getByLabel("Nome")).toHaveValue("");
	expect(app.api.callsTo("POST /platform-fees").at(-1)!.body).toEqual({
		active: true,
		applicationScope: "product",
		displayMode: "product_explicit",
		fixedValue: 75,
		name: "Conveniência",
		percentageValue: 250,
	});
});

test("a fee per order can only appear at checkout, and no percentage goes over 100", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	await app.goto(path);
	await form(page).getByLabel("Nome").fill("Pedido");
	await choose(form(page).getByLabel("Exibição"), "Embutida no preço");
	await choose(form(page).getByLabel("Aplicação"), "Por pedido");
	await expect(form(page).getByLabel("Exibição")).toContainText("Somente no checkout");
	await form(page).getByLabel("Exibição").press("Enter");
	await expect(page.getByRole("option")).toHaveText(["Somente no checkout"]);
	await page.keyboard.press("Escape");
	await form(page).getByLabel("Percentual").pressSequentially("101");
	await expect(form(page).getByLabel("Percentual")).toHaveValue("10%");
	await press(form(page).getByRole("button", { name: "Salvar" }));
	await expect(row(page, "^Pedido")).toContainText("Por pedido10,00%Checkout");
});

test("a fee is edited without changing where it applies", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	await app.goto(path);
	const open = row(page, "Taxa de serviço").getByRole("button", { name: "Editar" });
	const editor = page.getByRole("dialog", { exact: true, name: "Editar taxa" });
	await closesEveryWay(page, { cancel: "Descartar", open, title: "Editar taxa" });

	await open.press("Enter");
	await expect(editor.getByLabel("Aplicação")).toBeDisabled();
	await editor.getByLabel("Percentual").fill("");
	await expect(editor.getByRole("button", { name: "Salvar" })).toBeDisabled();
	await editor.getByLabel("Percentual").fill("5");
	const recover = app.api.fail("PATCH /platform-fees/{feeId}", 500);
	await press(editor.getByRole("button", { name: "Salvar" }));
	await dismissAlert(page, "Não foi possível atualizar a taxa.");
	await expect(editor.getByLabel("Percentual")).toHaveValue("5%");
	recover();
	await press(editor.getByRole("button", { name: "Salvar" }));
	await toast(page, "Taxa atualizada.");
	await expect(editor).toBeHidden();
	await expect(row(page, "Taxa de serviço")).toContainText("5,00%");
});

test("a fee is deleted only after confirming", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	await app.goto(path);
	const target = row(page, "Taxa de serviço");
	const recover = app.api.fail("DELETE /platform-fees/{feeId}", 500);
	await target.getByRole("button", { name: "Excluir" }).press("Enter");
	await expect(page.getByText("Excluir Taxa de serviço?")).toBeVisible();
	expect(app.api.callsTo("DELETE /platform-fees/{feeId}")).toHaveLength(0);
	await target.getByRole("button", { name: "Excluir" }).press("Enter");
	await dismissAlert(page, "Não foi possível excluir a taxa.");
	await expect(target).toBeVisible();
	recover();
	await confirmTwice(target, "Excluir");
	await toast(page, "Taxa excluída.");
	await expect(page.getByText("Nenhuma taxa cadastrada")).toBeVisible();
});

test("an owner is sent back to the panel", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	silencePanelHome(app);
	await app.goto(path);
	await expect(page).toHaveURL(/\/admin\/?$/);
	expect(app.api.callsTo("GET /platform-fees")).toHaveLength(0);
});
