import auth from "./support/api/domains/auth";
import branding from "./support/api/domains/branding";
import customerRecords, { makeCustomerRecord } from "./support/api/domains/customer-records";
import orders, { makeItem, makeOrder } from "./support/api/domains/orders";
import { expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import { closesEveryWay, press } from "./support/operation";

covers({ screens: ["/admin/customers", "/admin/customers/$customerId"] });

test("customers are listed, searched and opened", async ({ page }) => {
	const app = await openApp(page, { role: "manager" });
	app.api.state(customerRecords).customers = [
		makeCustomerRecord(app.company),
		makeCustomerRecord(app.company, {
			email: "novo@cliente.test",
			id: "new",
			lastOrderAt: null,
			name: "",
			orderCount: 0,
			phone: null,
			totalSpent: 0,
		}),
	];
	await app.goto("/admin/customers");
	const maria = page.getByRole("row", { name: /Maria Silva/ });
	await expect(maria).toContainText("5581911111111");
	await expect(maria).toContainText("R$ 50,00");
	await expect(maria).toContainText("01/01/2026");
	await expect(page.getByRole("row", { name: /novo@cliente\.test/ })).toContainText("Cliente");
	// Only the platform can enter as a customer.
	await expect(page.getByRole("button", { name: "Acessar como" })).toBeHidden();

	await page.getByLabel("Buscar clientes").fill("maria@");
	await expect(page.getByRole("row", { name: /novo@cliente\.test/ })).toBeHidden();
	await expect(maria).toBeVisible();
	await page.getByLabel("Buscar clientes").fill("ninguém");
	await expect(page.getByText("Nenhum cliente encontrado.")).toBeVisible();
	await page.getByLabel("Buscar clientes").fill("");
	await maria.getByRole("link", { name: "Ver histórico" }).press("Enter");
	await expect(page).toHaveURL(/\/admin\/customers\/customer\/?$/);
	expect(app.api.callsTo("GET /customers")[0]!.query.get("unitId")).toBe(app.unitId());
});

test("the list tells loading from failure", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const release = app.api.hold("GET /customers");
	app.api.state(customerRecords).customers = [];
	await app.goto("/admin/customers");
	await expect(page.getByLabel("Buscar clientes")).toBeVisible();
	await expect(page.getByText("Nenhum cliente encontrado.")).toBeHidden();
	release();
	await expect(page.getByText("Nenhum cliente encontrado.")).toBeVisible();
	app.api.fail("GET /customers", 500);
	await page.reload();
	await expect(page.getByText("Não foi possível carregar os clientes.")).toBeVisible({ timeout: 15_000 });
});

test("the platform enters the store as a customer, or is told it could not", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	const impersonate = "POST /auth/admin/impersonate-user";
	const recover = app.api.fail(impersonate, 403);
	app.api.override(impersonate, () => {
		Object.assign(app.api.state(auth).user, { name: "Maria Silva", role: "customer" });
		return { session: {}, user: app.api.state(auth).user };
	});
	await app.goto("/admin/customers");
	const enter = page.getByRole("button", { name: "Acessar como" });
	await press(enter);
	await expect(page.getByText("Não foi possível acessar como este cliente.")).toBeVisible();
	recover();
	await press(enter);
	await expect(page).toHaveURL(new RegExp(`^${app.origin}/(centro/?)?$`));
	expect(app.api.callsTo(impersonate).at(-1)!.body).toEqual({ userId: "customer-user" });
});

test("the history shows the numbers, the favourite products and each order", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.state(orders).orders = [
		makeOrder(app.company, {
			items: [makeItem({ quantity: 2 }), makeItem({ id: "x", productName: "Café" })],
		}),
		makeOrder(app.company, { id: "b", items: [makeItem({ quantity: 3 })], status: "entregue", total: 7700 }),
		makeOrder(app.company, { customerId: "someone-else", id: "c", total: 9900 }),
	];
	await app.goto("/admin/customers/customer");
	await expect(page.getByRole("heading", { name: "Maria Silva" })).toBeVisible();
	await expect(page.getByText("maria@cliente.test")).toBeVisible();
	await expect(page.getByText("Total gasto").locator("..")).toContainText("R$ 50,00");
	await expect(page.getByText("Ticket médio").locator("..")).toContainText("R$ 25,00");
	await expect(page.getByRole("listitem").filter({ hasText: /unidade/ })).toHaveText([
		/1Bolo de rolo5 unidades/,
		/2Café1 unidade/,
	]);
	// Cashback only exists in a company that uses it.
	await expect(page.getByText("Saldo de cashback")).toBeHidden();
	await expect(page.getByText("R$ 99,00")).toBeHidden();

	const row = page.getByRole("row", { name: /R\$ 77,00/ });
	await expect(row).toContainText("Entregue");
	await closesEveryWay(
		app,
		"Resumo do pedido",
		() => press(row.getByRole("button", { name: "Ver detalhes" })),
		"Fechar",
	);
	await press(row.getByRole("button", { name: "Ver detalhes" }));
	const summary = page.getByRole("dialog", { name: "Resumo do pedido" });
	await expect(summary).toContainText("R$ 77,00");
	// The operation of the order belongs to the board.
	await expect(summary).not.toContainText("Preparado por");
	await page.keyboard.press("Escape");
	await expect(summary).toBeHidden();
	await page.getByRole("link", { name: "Voltar para clientes" }).press("Enter");
	await expect(page.getByLabel("Buscar clientes")).toBeVisible();
});

test("a company with cashback sees the balance of the customer", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.state(branding).branding.loyaltyEnabled = true;
	await app.goto("/admin/customers/customer");
	await expect(page.getByText("Saldo de cashback").locator("..")).toContainText("R$ 3,00");
});

test("a customer without orders, and one that does not load", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.state(orders).orders = [];
	await app.goto("/admin/customers/customer");
	await expect(page.getByText("Este cliente ainda não fez pedidos.")).toBeVisible();
	await expect(page.getByText("Ainda não há produtos pedidos por este cliente.")).toBeVisible();
	await app.goto("/admin/customers/unknown");
	await expect(page.getByText("Não foi possível carregar os dados do cliente.")).toBeVisible({
		timeout: 15_000,
	});
});

test("an attendant is sent back to the orders", async ({ page }) => {
	const app = await openApp(page, { role: "attendant" });
	for (const path of ["/admin/customers", "/admin/customers/customer"]) {
		await app.goto(path);
		await expect(page).toHaveURL(/\/admin\/orders\/?$/);
	}
	expect(app.api.callsTo("GET /customers")).toEqual([]);
	expect(app.api.callsTo("GET /customers/{customerId}")).toEqual([]);
});
