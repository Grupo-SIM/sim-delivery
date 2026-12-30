import customerOrders, { makeOrder, makeOrderItem } from "./support/api/domains/customer-orders";
import payments, { settlePayment } from "./support/api/domains/payments";
import { expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import { customerOf, money } from "./support/store";

covers({ screens: ["/orders", "/orders/$orderId", "/$unitId/rate"] });

test.describe("list", () => {
	test("each order shows its state; only a finished one can be reviewed", async ({ page }) => {
		const app = await openApp(page);
		app.api.state(customerOrders).orders = [
			makeOrder({ id: "novo", status: "awaiting_payment" }),
			makeOrder({
				displayNumber: 41,
				id: "antigo",
				items: [makeOrderItem({ quantity: 3 })],
				status: "entregue",
				total: 6500,
			}),
		];
		await app.goto("/orders");
		const orders = page.locator("main li");
		await expect(orders).toHaveCount(2);
		await expect(orders.nth(0)).toContainText("Aguardando pagamento");
		await expect(orders.nth(0).getByRole("link", { name: "Avaliar pedido" })).toBeHidden();
		await expect(orders.nth(1)).toContainText("3 itens");
		await expect(orders.nth(1)).toContainText(money(6500));
		await orders.nth(1).getByRole("link", { name: "Avaliar pedido" }).click();
		await expect(page).toHaveURL(`${app.origin}/centro/rate?orderId=antigo`);
		await page.goBack();
		await orders.nth(0).getByRole("link").click();
		await expect(page).toHaveURL(`${app.origin}/orders/novo`);
	});

	test("no orders, orders being loaded and orders the API refuses", async ({ page }) => {
		const app = await openApp(page);
		app.api.state(customerOrders).orders = [];
		await app.goto("/orders");
		await expect(page.getByText("Você ainda não fez nenhum pedido.")).toBeVisible();
		const release = app.api.hold("GET /orders/mine");
		app.api.fail("GET /orders/mine", 500);
		await page.reload();
		await expect(page.locator("main .animate-pulse").first()).toBeVisible();
		release();
		await expect(page.getByText("Não foi possível carregar seus pedidos.")).toBeVisible({ timeout: 15_000 });
	});

	test("a visitor is asked to sign in and comes back here", async ({ page }) => {
		const app = await openApp(page, { role: "visitor" });
		await app.goto("/orders");
		await page.locator("main main").getByRole("link", { name: "Entrar" }).click();
		await expect(page).toHaveURL(/\/identify\?redirectTo=%2Forders/);
		expect(app.api.callsTo("GET /orders/mine")).toEqual([]);
	});
});

test.describe("order", () => {
	test("the page follows the order by itself until it can be reviewed", async ({ page }) => {
		const app = await openApp(page);
		const [order] = app.api.state(customerOrders).orders;
		await app.goto("/orders/order");
		await expect(page.getByText("Pedido #42")).toBeVisible();
		await expect(page.getByText("Código de entrega: 7391")).toBeVisible();
		await expect(page.getByText("A loja recebeu seu pedido.")).toBeVisible();
		await expect(page.locator("ol li")).toHaveText([
			/Pagamento confirmado/,
			/Em preparo/,
			/Pedido pronto/,
			/Saiu para entrega/,
			/Pedido entregue/,
		]);
		order!.status = "entregue";
		await expect(page.getByText("Esperamos que aproveite.")).toBeVisible({ timeout: 10_000 });
		await page.getByRole("link", { name: "Avaliar este pedido" }).click();
		await expect(page).toHaveURL(`${app.origin}/centro/rate?orderId=order`);
	});

	test("the tracking thanks the customer only on the first display", async ({ page }) => {
		const app = await openApp(page);
		await app.goto("/orders/order");
		await expect(page.getByText("Obrigado pelo seu pedido!")).toBeVisible();
		await page.reload();
		await expect(page.getByText("Obrigado pelo seu pedido!")).toBeHidden();
	});

	test("a pickup shows where to go and has no delivery", async ({ page }) => {
		const app = await openApp(page);
		Object.assign(app.api.state(customerOrders).orders[0]!, { deliveryMethod: "pickup", status: "pronto" });
		await app.goto("/orders/order");
		await expect(page.getByText("Seu pedido está pronto para retirada.")).toBeVisible();
		await expect(page.locator("ol")).not.toContainText("Saiu para entrega");
		await expect(page.getByRole("link", { name: "Abrir no mapa" })).toHaveAttribute(
			"href",
			/query=Rua%20Um%2C%20Centro%2C%20Recife/,
		);
	});

	test("the promised time is shown, and admitted when it has passed", async ({ page }) => {
		const app = await openApp(page);
		const [order] = app.api.state(customerOrders).orders;
		const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
		Object.assign(order!, { estimatedDeliveryFromAt: at(20), estimatedDeliveryToAt: at(40) });
		await app.goto("/orders/order");
		await expect(page.getByText(/Previsão de entrega: \d\d:\d\d – \d\d:\d\d/)).toBeVisible();
		Object.assign(order!, { estimatedDeliveryFromAt: at(-40), estimatedDeliveryToAt: at(-20) });
		await expect(page.getByText(/Atrasado, previsão era até/)).toBeVisible({ timeout: 10_000 });
	});

	for (const { changes, texts } of [
		{
			changes: { cancelReason: "Acabou o gás", status: "cancelado" },
			texts: ["Pedido cancelado", "Acabou o gás"],
		},
		{
			changes: { status: "falta_de_pagamento" },
			texts: ["Falta de pagamento", /não foi confirmado a tempo/],
		},
		{
			changes: { problemReason: "Endereço não encontrado", status: "problema" },
			texts: ["Pedido com problema", "Endereço não encontrado"],
		},
	])
		test(`an order in ${changes.status} explains why`, async ({ page }) => {
			const app = await openApp(page);
			Object.assign(app.api.state(customerOrders).orders[0]!, changes);
			await app.goto("/orders/order");
			for (const text of texts) await expect(page.getByText(text).first()).toBeVisible();
			await expect(page.getByRole("button", { name: /^Pagar/ })).toBeHidden();
		});

	test("an order waiting for payment is paid here", async ({ page }) => {
		const app = await openApp(page);
		Object.assign(app.api.state(customerOrders).orders[0]!, { status: "awaiting_payment", statusEvents: [] });
		await app.goto("/orders/order");
		await expect(page.getByText("Pague para a loja receber seu pedido.")).toBeVisible();
		await page.getByRole("button", { exact: true, name: "PIX" }).click();
		await expect(page.getByRole("img", { name: "QR Code PIX" })).toBeVisible();
		settlePayment(app.api, "confirmed");
		await expect(page.getByText("A loja recebeu seu pedido.")).toBeVisible({ timeout: 10_000 });
		await expect(page.getByRole("img", { name: "QR Code PIX" })).toBeHidden();
		expect(app.api.callsTo("POST /orders")).toEqual([]);
	});

	test("the payment waits for the CPF of the customer", async ({ page }) => {
		const app = await openApp(page);
		customerOf(app).cpf = null;
		Object.assign(app.api.state(customerOrders).orders[0]!, { status: "awaiting_payment" });
		await app.goto("/orders/order");
		await expect(page.getByText("Dados para pagamento")).toBeVisible();
		await page.getByLabel("CPF").fill("52998224725");
		await page.getByRole("button", { name: "Continuar para pagamento" }).click();
		await expect(page.getByRole("button", { exact: true, name: "PIX" })).toBeVisible();
		expect(app.api.state(payments).payments).toEqual([]);
	});

	test("an order of someone else is not found", async ({ page }) => {
		const app = await openApp(page);
		await app.goto("/orders/de-outra-pessoa");
		await expect(page.getByText("Não encontramos este pedido.")).toBeVisible({ timeout: 15_000 });
	});
});

for (const { path, title } of [
	{ path: "/orders/order", title: "Seu pedido" },
	{ path: "/centro/rate?orderId=order", title: "Avaliar pedido" },
])
	test(`${path} waits for the order`, async ({ page }) => {
		const app = await openApp(page);
		const release = app.api.hold("GET /orders/{orderId}/track");
		await app.goto(path);
		await expect(page.locator("main .animate-pulse").first()).toBeVisible();
		await expect(page.getByText("Não encontramos este pedido.")).toBeHidden();
		await expect(page.getByRole("heading", { name: title })).toBeHidden();
		release();
		await expect(page.getByRole("heading", { name: title })).toBeVisible();
	});

test.describe("review", () => {
	test("the order and each product are reviewed once", async ({ page }) => {
		const app = await openApp(page);
		Object.assign(app.api.state(customerOrders).orders[0]!, {
			items: [
				makeOrderItem({ productName: "Bolo" }),
				makeOrderItem({ id: "2", productName: "Bolo" }),
				makeOrderItem({ id: "3", productId: "juice", productName: "Suco" }),
			],
			status: "entregue",
		});
		await app.goto("/centro/rate?orderId=order");
		const send = page.getByRole("button", { name: "Enviar avaliação" });
		await expect(send).toBeDisabled();
		await page.getByRole("button", { name: "4 Avaliação" }).first().click();
		await page.getByLabel("Comentário (opcional)").first().fill("Muito bom");
		await send.click();
		await expect(page.getByText("Obrigado pela sua avaliação!")).toBeVisible();
		expect(app.api.callsTo("POST /reviews")[0]?.body).toMatchObject({ comment: "Muito bom", rating: 4 });

		// Bought twice, reviewed once.
		await expect(page.getByRole("button", { name: "5 Avaliação" })).toHaveCount(2);
		await page.getByRole("button", { name: "5 Avaliação" }).last().click();
		await page.getByRole("button", { exact: true, name: "Enviar" }).last().click();
		await expect(page.getByText("Suco — Obrigado pela avaliação!")).toBeVisible();
		await page.reload();
		await expect(page.getByText("Você já avaliou este pedido.")).toBeVisible();
		await expect(page.getByText("Suco — Obrigado pela avaliação!")).toBeVisible();
		await expect(page.getByRole("button", { name: "5 Avaliação" })).toHaveCount(1);
	});

	test("an unfinished order and a failure keep the comment", async ({ page }) => {
		const app = await openApp(page);
		await app.goto("/centro/rate?orderId=order");
		await page.getByRole("button", { name: "3 Avaliação" }).first().click();
		const comment = page.getByLabel("Comentário (opcional)").first();
		await comment.fill("Quase");
		await page.getByRole("button", { name: "Enviar avaliação" }).click();
		await expect(page.getByText("Este pedido ainda não está pronto para avaliação.")).toBeVisible();
		app.api.fail("POST /reviews", 500);
		await page.getByRole("button", { name: "Enviar avaliação" }).click();
		await expect(page.getByText("Não foi possível enviar sua avaliação.")).toBeVisible();
		await expect(comment).toHaveValue("Quase");
	});

	test("an order that does not exist cannot be reviewed", async ({ page }) => {
		const app = await openApp(page);
		await app.goto("/centro/rate?orderId=nada");
		await expect(page.getByText("Não encontramos este pedido.")).toBeVisible({ timeout: 15_000 });
	});
});
