import type { Page } from "@playwright/test";
import orders, { makeOrder, type Order } from "./support/api/domains/orders";
import { expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import { choose, closesEveryWay, dismissAlert, press, staffPickers } from "./support/operation";
import { dragTo, expectInColumn, openStatusModal, orderCard } from "./support/orders-board";

/** Every change of an order made from the board, in the modals that ask for something before it. */
covers({
	modals: [
		"AssignCourierModal",
		"AssignKitchenModal",
		"FinalizeOrderModal",
		"PhaseEstimateModal",
		"RefundModal",
		"UpdateStatusModal",
	],
});

const PATCH = "PATCH /orders/{orderId}/status";

async function openBoard(page: Page, order: Partial<Order> = {}, people = {}) {
	const app = await openApp(page, { role: "owner" });
	app.api.state(orders).orders = [makeOrder(app.company, order)];
	staffPickers(app, people);
	await app.goto("/admin/orders");
	await expect(orderCard(app, 42)).toBeVisible();
	return app;
}

/** The board of a computer, with every column in view: a phone has a compact list instead. */
async function wideBoard(page: Page, order: Partial<Order> = {}, people = {}) {
	await page.setViewportSize({ height: 900, width: 2600 });
	return openBoard(page, order, people);
}

test("cancelling a paid order needs a reason and refunds everything left", async ({ page }) => {
	const app = await openBoard(page, { payment: { status: "partially_refunded" }, refundedCents: 500 });
	const dialog = await openStatusModal(app);
	const save = dialog.getByRole("button", { exact: true, name: "Atualizar" });
	await expect(save).toBeDisabled();
	await press(dialog.getByRole("button", { name: "Cancelar pedido" }));
	await expect(save).toBeDisabled();
	await expect(dialog.getByLabel("Valor do estorno")).toHaveValue("R$ 20,00");
	await dialog.getByLabel("Motivo do cancelamento").fill("Cliente desistiu");
	await expect(save).toBeEnabled();
	await press(save);
	await expect(dialog).toBeHidden();
	await expectInColumn(app, 42, "Finalizado");
	// Nothing chosen about the refund: the API returns everything by the gateway.
	expect(app.api.callsTo(PATCH)[0]!.body).toEqual({ cancelReason: "Cliente desistiu", status: "cancelado" });

	await press(orderCard(app, 42).getByRole("button", { name: "Ver detalhes" }).first());
	await expect(page.getByRole("dialog", { name: "Resumo do pedido" })).toContainText("Cliente desistiu");
});

test("a refused refund cancels the order as pending and can be retried the same way or recorded manually", async ({
	page,
}) => {
	const app = await openBoard(page);
	app.api.state(orders).refundRefused = true;
	const dialog = await openStatusModal(app);
	await press(dialog.getByRole("button", { name: "Cancelar pedido" }));
	const reason = dialog.getByLabel("Motivo do cancelamento");
	await reason.fill("Acabou o gás");
	await press(dialog.getByRole("button", { exact: true, name: "Atualizar" }));
	await dismissAlert(app, /Pedido cancelado\. O estorno ficou pendente/);
	await expect(dialog).toBeHidden();
	await expectInColumn(app, 42, "Finalizado");
	expect(app.api.state(orders).orders[0]).toMatchObject({ refundPending: true, status: "cancelado" });

	app.api.state(orders).refundRefused = false;
	await press(orderCard(app, 42).getByRole("button", { name: "Estorno pendente" }));
	const refund = page.getByRole("dialog", { name: "Registrar estorno" });
	await choose(app, "Forma de estorno", "Manual (fora do sistema)");
	await refund.getByLabel("Valor do estorno").fill("10,00");
	await press(refund.getByRole("button", { name: "Registrar estorno" }));
	await expect(refund).toBeHidden();
	expect(app.api.callsTo("POST /payments/{orderId}/refund").at(-1)!.body).toEqual({
		amount: 1000,
		method: "manual",
		reason: undefined,
	});
	expect(app.api.state(orders).orders[0]).toMatchObject({ refundedCents: 1000, refundPending: false });
});

test("cashback is a way to refund only in a company that uses it, and an unpaid order has no refund", async ({
	page,
}) => {
	const app = await openBoard(page);
	let dialog = await openStatusModal(app);
	await press(dialog.getByRole("button", { name: "Cancelar pedido" }));
	await press(dialog.getByRole("button", { name: "Forma de estorno" }));
	await expect(page.getByRole("option")).toHaveText(["Gateway de pagamento", "Manual (fora do sistema)"]);

	app.api.state(orders).orders[0]!.payment = null;
	await page.reload();
	dialog = await openStatusModal(app);
	await press(dialog.getByRole("button", { name: "Cancelar pedido" }));
	await expect(dialog.getByLabel("Motivo do cancelamento")).toBeVisible();
	await expect(dialog.getByText("Valor do estorno")).toBeHidden();
});

test("a problem needs a description, which the card shows", async ({ page }) => {
	const app = await openBoard(page);
	const dialog = await openStatusModal(app);
	await press(dialog.getByRole("button", { name: "Registrar pendência" }));
	const save = dialog.getByRole("button", { exact: true, name: "Atualizar" });
	await expect(save).toBeDisabled();
	await dialog.getByLabel("Motivo da pendência").fill("Faltou o refrigerante");
	await press(save);
	await expect(dialog).toBeHidden();
	await expectInColumn(app, 42, "Problema");
	expect(app.api.state(orders).orders[0]!.problemReason).toBe("Faltou o refrigerante");
});

test("a pickup order is never sent for delivery", async ({ page }) => {
	const app = await openBoard(page, {
		address: null,
		deliveryFee: 0,
		deliveryMethod: "pickup",
		status: "pronto",
	});
	await expect(orderCard(app, 42).getByRole("button", { name: "Atribuir" })).toBeHidden();
	const dialog = await openStatusModal(app);
	await expect(dialog.getByRole("button", { name: "Marcar como retirado" })).toBeVisible();
	await expect(dialog.getByRole("button", { name: "Saiu para entrega" })).toBeHidden();
});

test("the board can close the day from its header", async ({ page }) => {
	const app = await openBoard(page);
	await press(page.getByRole("button", { name: "Encerrar o dia" }));
	await expect(page.getByText("Dia encerrado.")).toBeVisible();
	expect(app.api.callsTo("POST /orders/close-day")).toHaveLength(1);
});

test("the status modal closes without changing the order", async ({ page }) => {
	const app = await openBoard(page);
	await closesEveryWay(
		app,
		"Atualizar status do pedido",
		async () => {
			const dialog = await openStatusModal(app);
			// What was chosen before is gone.
			await expect(dialog.getByRole("button", { exact: true, name: "Atualizar" })).toBeDisabled();
			await press(dialog.getByRole("button", { name: "Marcar como pronto" }));
		},
		"Cancelar",
	);
	expect(app.api.callsTo(PATCH)).toEqual([]);
});

test("leaving for delivery asks who takes the order", async ({ page }) => {
	const app = await openBoard(page, { status: "pronto" });
	const dialog = await openStatusModal(app);
	await press(dialog.getByRole("button", { name: "Saiu para entrega" }));
	await press(dialog.getByRole("button", { exact: true, name: "Atualizar" }));
	const picker = page.getByRole("dialog", { name: "Atribuir entrega" });
	await expect(picker.getByRole("button", { exact: true, name: "Atribuir" })).toBeDisabled();

	await picker.getByLabel("Buscar entregador").fill("ninguém");
	await expect(picker.getByText("Nenhum entregador disponível no momento.")).toBeVisible();
	await picker.getByLabel("Buscar entregador").fill("");
	await press(picker.getByRole("button", { exact: true, name: "Entregador" }));
	// Only the couriers of the unit of the order.
	await expect(page.getByRole("option")).toHaveText(["Carlos Entrega"]);
	await press(picker.getByRole("button", { exact: true, name: "Entregador" }));
	await expect(page.getByRole("option")).toHaveCount(0);
	await picker.getByLabel("Buscar entregador").fill("carlos");
	await choose(app, "Entregador", "Carlos Entrega");
	await press(picker.getByRole("button", { exact: true, name: "Atribuir" }));
	await expect(page.getByText("Entregador atribuído")).toBeVisible();
	await expect(dialog).toBeHidden();
	await expectInColumn(app, 42, "Saiu para entrega");
	await press(orderCard(app, 42).getByRole("button", { name: "Ver detalhes" }).first());
	await expect(page.getByRole("dialog", { name: "Resumo do pedido" })).toContainText("Carlos Entrega");
	expect(app.api.callsTo("POST /deliveries").map(call => call.body)).toEqual([
		{ courierId: "courier", orderId: "order" },
	]);
});

test("an order can leave without a courier", async ({ page }) => {
	const app = await openBoard(page, { status: "pronto" });
	const dialog = await openStatusModal(app);
	await press(dialog.getByRole("button", { name: "Saiu para entrega" }));
	await press(dialog.getByRole("button", { exact: true, name: "Atualizar" }));
	await press(page.getByRole("button", { name: "Sair sem entregador" }));
	await expect(dialog).toBeHidden();
	await expectInColumn(app, 42, "Saiu para entrega");
	expect(app.api.callsTo("POST /deliveries")).toEqual([]);
});

test("the courier and the cook are chosen from the card", async ({ page }) => {
	const app = await wideBoard(page, { status: "pronto" });
	const card = orderCard(app, 42);
	const assign = () => press(card.getByRole("button", { name: "Atribuir" }));
	await closesEveryWay(app, "Atribuir entrega", assign, "Cancelar");

	const recover = app.api.fail("POST /deliveries", 500);
	await assign();
	await choose(app, "Entregador", "Carlos Entrega");
	const picker = page.getByRole("dialog", { name: "Atribuir entrega" });
	await press(picker.getByRole("button", { exact: true, name: "Atribuir" }));
	await dismissAlert(app, "Não foi possível atribuir a entrega.");
	await expect(picker.getByRole("button", { name: "Entregador" })).toContainText("Carlos Entrega");
	recover();
	await press(picker.getByRole("button", { exact: true, name: "Atribuir" }));
	await expect(picker).toBeHidden();
	await expect(card.getByRole("button", { name: "Carlos Entrega" })).toBeVisible();
	await expectInColumn(app, 42, "Pronto");

	app.api.state(orders).orders = [makeOrder(app.company)];
	await page.reload();
	const kitchen = page.getByRole("dialog", { name: "Definir responsável pela cozinha" });
	await closesEveryWay(app, "Definir responsável pela cozinha", assign, "Cancelar");
	const recoverStatus = app.api.fail(PATCH, 500);
	await assign();
	await choose(app, "Preparado por", "Clara Cozinha");
	await press(kitchen.getByRole("button", { name: "Salvar" }));
	await dismissAlert(app, "Não foi possível atualizar a pessoa responsável.");
	recoverStatus();
	await press(kitchen.getByRole("button", { name: "Salvar" }));
	await expect(page.getByText("Responsável pela cozinha salvo.")).toBeVisible();
	const cook = card.getByRole("button", { name: "Clara Cozinha" });
	await expect(cook).toBeVisible();
	await expectInColumn(app, 42, "Recebido");

	await press(cook);
	await choose(app, "Preparado por", "Remover atribuição");
	await press(kitchen.getByRole("button", { name: "Salvar" }));
	await expect(card.getByRole("button", { name: "Atribuir" })).toBeVisible();
	expect(app.api.state(orders).orders[0]!.preparedBy).toBeNull();
});

test("a unit without a kitchen team says so", async ({ page }) => {
	const app = await wideBoard(page, {}, { cooks: false });
	await press(orderCard(app, 42).getByRole("button", { name: "Atribuir" }));
	const kitchen = page.getByRole("dialog", { name: "Definir responsável pela cozinha" });
	await expect(kitchen.getByText("Nenhuma pessoa da cozinha disponível.")).toBeVisible();
	await expect(kitchen.getByRole("button", { name: "Salvar" })).toBeDisabled();
});

test("the estimate of an order in preparation is changed from its details", async ({ page }) => {
	const app = await openBoard(page, { status: "em_preparo" });
	const summary = page.getByRole("dialog", { name: "Resumo do pedido" });
	await press(orderCard(app, 42).getByRole("button", { name: "Ver detalhes" }).first());
	const edit = summary.getByRole("button", { name: "Editar previsão" });
	await expect(edit).toContainText("Sem previsão");
	const open = () => press(edit);
	const estimate = page.getByRole("dialog", { name: "Estimar tempo de preparo" });
	await closesEveryWay(app, "Estimar tempo de preparo", open, "Cancelar");
	await expect(summary).toBeVisible();

	await open();
	const minutes = estimate.getByLabel("Tempo estimado");
	const confirm = estimate.getByRole("button", { name: "Confirmar previsão" });
	await expect(minutes).toHaveValue("15 min");
	for (const invalid of ["0", "1441", ""]) {
		await minutes.fill(invalid);
		await expect(confirm).toBeDisabled();
	}
	const recover = app.api.fail(PATCH, 500);
	await minutes.fill("1440");
	await press(confirm);
	await dismissAlert(app, "Não foi possível atualizar a previsão agora.");
	await expect(minutes).toHaveValue("1440 min");
	recover();
	await press(estimate.getByRole("button", { exact: true, name: "30 min" }));
	await press(confirm);
	await expect(page.getByText("Previsão atualizada.")).toBeVisible();
	await expect(estimate).toBeHidden();
	await expect.poll(() => app.api.state(orders).orders[0]!.estimatedStatusCompletionAt).not.toBeNull();
	expect(app.api.callsTo(PATCH).at(-1)!.body).toEqual({ estimatedMinutes: 30, status: "em_preparo" });
});

test("the estimate can be removed", async ({ page }) => {
	const app = await openBoard(page, {
		estimatedStatusCompletionAt: new Date(Date.now() + 20 * 60_000).toISOString(),
		status: "em_preparo",
	});
	await press(orderCard(app, 42).getByRole("button", { name: "Ver detalhes" }).first());
	await press(page.getByRole("button", { name: "Editar previsão" }));
	await press(page.getByRole("button", { name: "Sem estimativa" }));
	await expect(page.getByText("Previsão removida.")).toBeVisible();
	expect(app.api.state(orders).orders[0]!.estimatedStatusCompletionAt).toBeNull();
});

test("a card that leaves the board while its modal closes does not take the user off the page", async ({
	page,
}) => {
	// A slow browser: the card moves to another column before the page has gone back.
	await page.addInitScript(() => {
		const back = history.back.bind(history);
		history.back = () => setTimeout(back, 400);
	});
	const app = await openBoard(page);
	const dialog = await openStatusModal(app);
	await press(dialog.getByRole("button", { name: "Marcar como pronto" }));
	await press(dialog.getByRole("button", { exact: true, name: "Atualizar" }));
	await expectInColumn(app, 42, "Pronto");
	await page.waitForTimeout(1000);
	await expect(page).toHaveURL(`${app.origin}/admin/orders`);

	app.api.state(orders).orders[0]!.status = "em_preparo";
	await page.reload();
	await press(orderCard(app, 42).getByRole("button", { name: "Ver detalhes" }).first());
	await press(page.getByRole("button", { name: "Editar previsão" }));
	// The kitchen finishes the order at the same moment.
	app.api.override(PATCH, (request, _, context) => {
		const answer = orders.handlers[PATCH]!(request, context.state(orders), context);
		context.state(orders).orders[0]!.status = "pronto";
		return answer;
	});
	await press(page.getByRole("button", { name: "Confirmar previsão" }));
	await expect(page.getByText("Previsão atualizada.")).toBeVisible();
	await page.waitForTimeout(1500);
	await expect(page).toHaveURL(new RegExp(`^${app.origin}/admin/orders`));
	await expectInColumn(app, 42, "Pronto");
});

test.describe("dragging the cards", () => {
	test("to Em preparo asks for the estimate and the cook", async ({ page }) => {
		const app = await wideBoard(page);
		await dragTo(app, 42, "Em preparo");
		const estimate = page.getByRole("dialog", { name: "Estimar tempo de preparo" });
		await expect(estimate).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(estimate).toBeHidden();
		await expectInColumn(app, 42, "Recebido");

		await dragTo(app, 42, "Em preparo");
		await press(estimate.getByRole("button", { exact: true, name: "45 min" }));
		await choose(app, "Cozinheiro", "Clara Cozinha");
		await press(estimate.getByRole("button", { name: "Confirmar previsão" }));
		await expect(estimate).toBeHidden();
		await expectInColumn(app, 42, "Em preparo");
		await expect(orderCard(app, 42)).toContainText(/Prazo \d{2}:\d{2}/);
		await expect(orderCard(app, 42)).toContainText("Clara Cozinha");
		expect(app.api.callsTo(PATCH).map(call => call.body)).toEqual([
			{ estimatedMinutes: 45, preparedById: "cook", status: "em_preparo" },
		]);
	});

	test("to Finalizado asks how it ended", async ({ page }) => {
		const app = await wideBoard(page, { status: "saiu_para_entrega" });
		await closesEveryWay(
			app,
			"Como este pedido foi finalizado?",
			() => dragTo(app, 42, "Finalizado"),
			"Cancelar",
		);
		await expectInColumn(app, 42, "Saiu para entrega");

		await dragTo(app, 42, "Finalizado");
		const dialog = page.getByRole("dialog", { name: "Como este pedido foi finalizado?" });
		const confirm = dialog.getByRole("button", { name: "Confirmar intenção" });
		await expect(confirm).toBeDisabled();
		await press(dialog.getByRole("button", { name: /^Cancelado/ }));
		await dialog.getByLabel("Motivo do cancelamento").fill("Endereço errado");
		await press(dialog.getByRole("button", { name: /^Entregue/ }));
		await expect(dialog.getByLabel("Motivo do cancelamento")).toBeHidden();
		await press(confirm);
		await expect(page.getByText("Pedido movido para Finalizado.")).toBeVisible();
		await expectInColumn(app, 42, "Finalizado");
		expect(app.api.callsTo(PATCH).at(-1)!.body).toEqual({ status: "entregue" });
	});

	test("cancelling a card with a refused refund keeps it pending", async ({ page }) => {
		const app = await wideBoard(page, { status: "saiu_para_entrega" });
		app.api.state(orders).refundRefused = true;
		await dragTo(app, 42, "Finalizado");
		const dialog = page.getByRole("dialog", { name: "Como este pedido foi finalizado?" });
		await press(dialog.getByRole("button", { name: /^Cancelado/ }));
		await dialog.getByLabel("Motivo do cancelamento").fill("Endereço errado");
		await press(dialog.getByRole("button", { name: "Confirmar intenção" }));
		await dismissAlert(app, /Pedido cancelado\. O estorno ficou pendente/);
		await expectInColumn(app, 42, "Finalizado");
		expect(app.api.state(orders).orders[0]).toMatchObject({ refundPending: true, status: "cancelado" });
	});

	test("to Problema asks what happened", async ({ page }) => {
		const app = await wideBoard(page);
		const dialog = page.getByRole("dialog", { name: "Registrar pendência" });
		await closesEveryWay(app, "Registrar pendência", () => dragTo(app, 42, "Problema"), "Descartar");
		await dragTo(app, 42, "Problema");
		const save = dialog.getByRole("button", { name: "Salvar pendência" });
		await expect(save).toBeDisabled();
		await dialog.getByLabel("O que aconteceu").fill("Caiu no chão");
		const recover = app.api.fail(PATCH, 500);
		await press(save);
		await dismissAlert(app, "Não foi possível registrar a pendência agora.");
		await expect(dialog.getByLabel("O que aconteceu")).toHaveValue("Caiu no chão");
		recover();
		await press(save);
		await expect(dialog).toBeHidden();
		await expectInColumn(app, 42, "Problema");
		await expect(orderCard(app, 42)).toContainText("Caiu no chão");
	});

	test("to a column the order cannot go to explains why", async ({ page }) => {
		const app = await wideBoard(page, { address: null, deliveryMethod: "pickup", status: "pronto" });
		await dragTo(app, 42, "Saiu para entrega");
		await dismissAlert(app, "Pedido para retirada não pode ser enviado para entrega.");
		await dragTo(app, 42, "Aguardando pagamento");
		await dismissAlert(app, "Não é possível voltar um pedido para Aguardando pagamento");
		await expectInColumn(app, 42, "Pronto");

		app.api.state(orders).orders = [
			makeOrder(app.company, { payment: { status: "refunded" }, refundedCents: 2500, status: "cancelado" }),
		];
		await page.reload();
		await expect(orderCard(app, 42)).toBeVisible();
		await dragTo(app, 42, "Recebido");
		await dismissAlert(app, "Este pedido já foi estornado ao cliente e não pode ser reaberto.");
		expect(app.api.callsTo(PATCH)).toEqual([]);
	});

	test("to Saiu para entrega asks for the courier, only when the unit has one", async ({ page }) => {
		const app = await wideBoard(page, { status: "pronto" });
		await dragTo(app, 42, "Saiu para entrega");
		await choose(app, "Entregador", "Carlos Entrega");
		await press(
			page
				.getByRole("dialog", { name: "Atribuir entrega" })
				.getByRole("button", { exact: true, name: "Atribuir" }),
		);
		await expectInColumn(app, 42, "Saiu para entrega");

		staffPickers(app, { couriers: false });
		app.api.state(orders).orders = [makeOrder(app.company, { status: "pronto" })];
		await page.reload();
		await expect(orderCard(app, 42)).toBeVisible();
		await dragTo(app, 42, "Saiu para entrega");
		await expectInColumn(app, 42, "Saiu para entrega");
		await expect(page.getByRole("dialog")).toBeHidden();
	});
});
