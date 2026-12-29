import type { Page } from "@playwright/test";
import inventory, { type InventoryMovement } from "./support/api/domains/inventory";
import { type App, expect, openApp, test } from "./support/app";
import { createdAt } from "./support/company";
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
	modals: ["CreateInventoryItemModal", "InventoryMovementModal"],
	screens: ["/admin/inventory", "/admin/inventory/movements"],
});

const PATH = "/admin/inventory";
const MOVEMENTS = "/admin/inventory/movements";

const group = (page: Page, name: string) => page.getByRole("button", { name: new RegExp(`^${name}`) });
const balanceRow = (page: Page, unit: string) => page.getByRole("row", { name: new RegExp(unit) });

const movementOf = (app: App, changes: Partial<InventoryMovement>): InventoryMovement => ({
	balanceAfter: 0,
	createdAt,
	id: "movement",
	inventoryItemId: "copo",
	inventoryItemName: "Copo",
	quantity: 1,
	reason: "",
	type: "entry",
	unitCostCents: null,
	unitId: app.unitId("centro"),
	unitName: "Aurora Centro",
	...changes,
});

test("shows balance, reserve, cost and coverage of each unit", async ({ page }) => {
	const app = await openApp(page, { role: "owner", units: ["centro", "praia"] });
	await app.goto(PATH);
	await expect(group(page, "Copo")).toContainText("Unidade · 2 unidades");
	await expect(balanceRow(page, "Aurora Centro")).toBeHidden();
	await group(page, "Copo").click();
	const cells = balanceRow(page, "Aurora Centro").getByRole("cell");
	await expect(cells.nth(2)).toHaveText("90");
	await expect(cells.nth(3)).toHaveText("10");
	await expect(cells.nth(4)).toHaveText("R$ 0,25");
	await expect(cells.nth(5)).toHaveText("3 dias");
	await expect(balanceRow(page, "Praia")).toBeVisible();
	await group(page, "Copo").click();
	await expect(balanceRow(page, "Aurora Centro")).toBeHidden();
	await group(page, "Farinha").click();
	await expect(balanceRow(page, "Aurora Centro")).toContainText("Sem histórico");
});

test("filters by unit, situation and text", async ({ page }) => {
	const app = await openApp(page, { role: "owner", units: ["centro", "praia"] });
	await selectUnit(page, app.unitId("centro"));
	await app.goto(PATH);
	await expect(group(page, "Copo")).toContainText("1 unidade");
	const status = page.getByRole("button", { name: "Situação" });
	await choose(status, "Cobertura baixa");
	await expect(group(page, "Farinha")).toBeHidden();
	await expect(group(page, "Copo")).toBeVisible();
	await choose(status, "Saldo negativo");
	await expect(page.getByText("Nenhum saldo de estoque encontrado.")).toBeVisible();
	await choose(status, "Todos");
	await page.getByLabel("Buscar").fill("fari");
	await expect(group(page, "Copo")).toBeHidden();
	await expect(group(page, "Farinha")).toBeVisible();
});

test("shows the loading, empty and failed states", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.state(inventory).items = [];
	const release = app.api.hold("GET /inventory/overview");
	await app.goto(PATH);
	await expect(page.getByRole("heading", { exact: true, name: "Estoque" })).toBeVisible();
	await expect(page.getByText("Nenhum saldo de estoque encontrado.")).toBeHidden();
	release();
	await expect(page.getByText("Nenhum saldo de estoque encontrado.")).toBeVisible();
	app.api.fail("GET /inventory/overview", 500);
	await page.reload();
	await expect(page.getByText("Não foi possível carregar o estoque.")).toBeVisible({ timeout: 15_000 });
});

test("creates an item in the modal, which closes in every way", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const recover = app.api.fail("POST /inventory/items", 500);
	await app.goto(PATH);
	const open = () => page.getByRole("button", { name: "Adicionar insumo" }).click();
	await closesEveryWay(page, "Novo insumo", open, ["Cancelar", "Fechar"]);
	await open();
	const modal = dialog(page, "Novo insumo");
	const save = modal.getByRole("button", { name: "Salvar" });
	await expect(save).toBeDisabled();
	await modal.getByLabel("Nome").fill("Leite");
	await choose(modal.getByRole("button", { name: "Unidade de medida" }), "Mililitro");
	await save.click();
	await dismissAlert(page, "Não foi possível criar o insumo.");
	await expect(modal.getByLabel("Nome")).toHaveValue("Leite");
	recover();
	await save.click();
	await expect(modal).toBeHidden();
	await expect(page.getByText("Insumo criado.")).toBeVisible();
	await expect(group(page, "Leite")).toContainText("Mililitro");
	expect(app.api.callsTo("POST /inventory/items").at(-1)?.body).toEqual({
		name: "Leite",
		unit: "milliliter",
	});
	await open();
	await expect(modal.getByLabel("Nome")).toHaveValue("");
});

test("registers an entry with its total cost, keeping the form when the server fails", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const recover = app.api.fail("POST /inventory/movements", 500);
	await app.goto(PATH);
	const open = () => page.getByRole("button", { name: "Registrar movimentação" }).click();
	await closesEveryWay(page, "Nova movimentação", open, ["Cancelar", "Fechar"]);
	await open();
	const modal = dialog(page, "Nova movimentação");
	const save = modal.getByRole("button", { name: "Salvar" });
	await choose(modal.getByRole("button", { exact: true, name: "Unidade" }), "Aurora Centro");
	await choose(modal.getByRole("button", { name: "Insumo" }), "Farinha");
	await typeNumber(modal.getByLabel("Quantidade"), "1000000");
	await expect(modal.getByLabel("Quantidade")).toHaveValue("1.000,000");
	await expect(save).toBeDisabled();
	await typeNumber(modal.getByLabel("Custo total"), "550");
	await modal.getByLabel("Motivo").fill("Compra semanal");
	await save.click();
	await dismissAlert(page, "Não foi possível registrar a movimentação.");
	await expect(modal.getByLabel("Motivo")).toHaveValue("Compra semanal");
	recover();
	await save.click();
	await expect(page.getByText("Movimentação registrada.")).toBeVisible();
	await expect(modal).toBeHidden();
	await group(page, "Farinha").click();
	await expect(balanceRow(page, "Aurora Centro").getByRole("cell").nth(2)).toHaveText("1.000");
	expect(app.api.callsTo("POST /inventory/movements").at(-1)?.body).toMatchObject({
		inventoryItemId: "farinha",
		quantity: 1000,
		reason: "Compra semanal",
		type: "entry",
		unitId: app.unitId("centro"),
	});
});

test("a correction replaces the balance, down to zero, without asking for the cost", async ({ page }) => {
	const app = await openApp(page, { role: "manager" });
	await app.goto(PATH);
	await page.getByRole("button", { name: "Registrar movimentação" }).click();
	const modal = dialog(page, "Nova movimentação");
	// The unit of the panel comes chosen.
	await expect(modal.getByRole("button", { exact: true, name: "Unidade" })).toHaveText("Aurora Centro");
	await choose(modal.getByRole("button", { name: "Insumo" }), "Copo");
	await choose(modal.getByRole("button", { name: "Tipo" }), "Correção");
	await expect(modal.getByLabel("Custo total")).toBeHidden();
	await typeNumber(modal.getByLabel("Novo saldo"), "0");
	await modal.getByRole("button", { name: "Salvar" }).click();
	await expect(modal).toBeHidden();
	await group(page, "Copo").click();
	await expect(balanceRow(page, "Aurora Centro").getByRole("cell").nth(2)).toHaveText("-10");
});

test("the cost of an item bought by the gram keeps the fraction of a cent", async ({ page }) => {
	const app = await openApp(page, { role: "manager" });
	await app.goto(PATH);
	await page.getByRole("button", { name: "Registrar movimentação" }).click();
	const modal = dialog(page, "Nova movimentação");
	await choose(modal.getByRole("button", { name: "Insumo" }), "Farinha");
	await typeNumber(modal.getByLabel("Quantidade"), "1000000");
	await typeNumber(modal.getByLabel("Custo total"), "550");
	await modal.getByRole("button", { name: "Salvar" }).click();
	await expect(modal).toBeHidden();
	expect(app.api.callsTo("POST /inventory/movements")[0]?.body.unitCostCents).toBe(0.55);
});

for (const [action, type, expected] of [
	["Registrar entrada", "entry", "95"],
	["Registrar saída", "loss", "85"],
] as const)
	test(`"${action}" of a row already knows the item, the unit and the type`, async ({ page }) => {
		const app = await openApp(page, { role: "owner", units: ["centro", "praia"] });
		await app.goto(PATH);
		await group(page, "Copo").click();
		await balanceRow(page, "Praia").getByRole("button", { name: action }).click();
		const modal = dialog(page, "Registrar movimentação");
		for (const name of ["Insumo", "Tipo", "Unidade"])
			await expect(modal.getByRole("button", { exact: true, name })).toBeHidden();
		await typeNumber(modal.getByLabel("Quantidade"), "5000");
		if (type === "entry") await typeNumber(modal.getByLabel("Custo total"), "1000");
		else await expect(modal.getByLabel("Custo total")).toBeHidden();
		await modal.getByRole("button", { name: "Salvar" }).click();
		await expect(modal).toBeHidden();
		await expect(balanceRow(page, "Praia").getByRole("cell").nth(2)).toHaveText(expected);
		expect(app.api.callsTo("POST /inventory/movements")[0]?.body).toMatchObject({
			inventoryItemId: "copo",
			quantity: 5,
			type,
			unitId: app.unitId("praia"),
		});
	});

test("removes an item only after confirming, and says when it could not", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const recover = app.api.fail("PATCH /inventory/items/{itemId}", 500);
	await app.goto(PATH);
	const remove = page.getByRole("row", { name: /Copo/ }).getByRole("button", { name: "Apagar insumo" });
	await remove.click();
	await expect(page.getByText("Apagar o insumo Copo? O histórico será preservado.").first()).toBeVisible();
	expect(app.api.callsTo("PATCH /inventory/items/{itemId}")).toEqual([]);
	await remove.click();
	await dismissAlert(page, "Não foi possível apagar o insumo.");
	recover();
	await remove.click();
	await remove.click();
	await expect(group(page, "Copo")).toBeHidden();
	await expect(page.getByText("Insumo apagado.")).toBeVisible();
	expect(app.api.callsTo("PATCH /inventory/items/{itemId}").at(-1)?.body).toEqual({ active: false });
});

test("the attendant only reads the stock and its movements", async ({ page }) => {
	const app = await openApp(page, { role: "attendant" });
	await app.goto(PATH);
	await group(page, "Copo").click();
	await expect(balanceRow(page, "Aurora Centro")).toBeVisible();
	for (const name of ["Adicionar insumo", "Registrar movimentação", "Registrar entrada", "Apagar insumo"])
		await expect(page.getByRole("button", { name })).toBeHidden();
	await page.getByRole("link", { name: "Ver movimentações" }).click();
	await expect(page.getByRole("heading", { name: "Movimentações de estoque" })).toBeVisible();
	await expect(page.getByRole("button", { name: "Registrar movimentação" })).toBeHidden();
});

test("the kitchen is sent to the orders", async ({ page }) => {
	const app = await openApp(page, { role: "kitchen" });
	stubOrders(app);
	await app.goto(PATH);
	await expect(page).toHaveURL(/\/admin\/orders/);
	await app.goto(MOVEMENTS);
	await expect(page).toHaveURL(/\/admin\/orders/);
});

test("movements are listed with their sign and filtered by item, type and reason", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.state(inventory).movements = [
		movementOf(app, { id: "a", quantity: 12.5, reason: "Compra da semana" }),
		movementOf(app, { id: "b", quantity: -2, reason: "Quebrou", type: "loss" }),
		movementOf(app, {
			id: "c",
			inventoryItemId: "farinha",
			inventoryItemName: "Farinha",
			quantity: 3,
			reason: "Contagem",
			type: "adjustment",
		}),
	];
	await app.goto(MOVEMENTS);
	const purchase = page.getByRole("row", { name: /Compra da semana/ });
	const broken = page.getByRole("row", { name: /Quebrou/ });
	const count = page.getByRole("row", { name: /Contagem/ });
	await expect(purchase).toContainText("+12,5");
	await expect(purchase).toContainText("Entrada");
	await expect(broken).toContainText("Saída");
	await expect(broken).toContainText("-2");
	await expect(count).toContainText("Correção");

	await choose(page.getByRole("button", { name: "Insumo" }), "Farinha");
	await expect(purchase).toBeHidden();
	await expect(count).toBeVisible();
	await choose(page.getByRole("button", { name: "Insumo" }), "Todos os insumos");
	await choose(page.getByRole("button", { name: "Tipo" }), "Saída");
	await expect(count).toBeHidden();
	await expect(broken).toBeVisible();
	await choose(page.getByRole("button", { name: "Tipo" }), "Todos os tipos");
	await page.getByLabel("Buscar").fill("compra");
	await expect(broken).toBeHidden();
	await expect(purchase).toBeVisible();
	await page.getByRole("link", { name: "Voltar ao estoque" }).click();
	await expect(page.getByRole("heading", { exact: true, name: "Estoque" })).toBeVisible();
});

test("movements show the loading, empty and failed states", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const release = app.api.hold("GET /inventory/movements");
	await app.goto(MOVEMENTS);
	await expect(page.getByRole("heading", { name: "Movimentações de estoque" })).toBeVisible();
	await expect(page.getByText("Nenhuma movimentação encontrada.")).toBeHidden();
	release();
	await expect(page.getByText("Nenhuma movimentação encontrada.")).toBeVisible();
	app.api.fail("GET /inventory/movements", 500);
	await page.reload();
	await expect(page.getByText("Não foi possível carregar o estoque.")).toBeVisible({ timeout: 15_000 });
});

test("a movement registered on the history shows up in it", async ({ page }) => {
	const app = await openApp(page, { role: "manager" });
	await app.goto(MOVEMENTS);
	await expect(page.getByText("Nenhuma movimentação encontrada.")).toBeVisible();
	await page.getByRole("button", { name: "Registrar movimentação" }).click();
	const modal = dialog(page, "Nova movimentação");
	await choose(modal.getByRole("button", { name: "Insumo" }), "Copo");
	await choose(modal.getByRole("button", { name: "Tipo" }), "Saída");
	await typeNumber(modal.getByLabel("Quantidade"), "4000");
	await modal.getByLabel("Motivo").fill("Venceu");
	await modal.getByRole("button", { name: "Salvar" }).click();
	await expect(modal).toBeHidden();
	await expect(page.getByRole("row", { name: /Venceu/ })).toContainText("-4");
});
