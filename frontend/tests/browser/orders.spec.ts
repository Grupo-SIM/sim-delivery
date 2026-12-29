import orders, { makeItem, makeOrder } from "./support/api/domains/orders";
import { type App, expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import { boardColumn, expectInColumn, openStatusModal, orderCard } from "./support/orders-board";
import { choose, closesEveryWay, dismissAlert, press, staffPickers } from "./support/operation";

covers({ modals: ["OrderSummaryModal"], screens: ["/admin/orders"] });

const board = async (app: App) => {
	await app.goto("/admin/orders");
	await expect(app.page.getByRole("heading", { exact: true, name: "Pedidos" })).toBeVisible();
};

/** Until the list stops being asked for: the unit filter and the event stream each ask once more after the first paint. */
async function settled(app: App) {
	const asked = () => app.api.callsTo("GET /orders").length;
	await expect(async () => {
		const before = asked();
		await app.page.waitForTimeout(700);
		expect(asked()).toBe(before);
	}).toPass();
}

test("each order is in the column of its status, with the totals of what was sold", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const { company } = app;
	app.api.state(orders).orders = [
		makeOrder(company),
		makeOrder(company, { customerName: "João Souza", displayNumber: 43, id: "b", status: "pronto" }),
		makeOrder(company, {
			cancelReason: "Desistiu",
			displayNumber: 44,
			id: "c",
			payment: { status: "refunded" },
			refundedCents: 2500,
			status: "cancelado",
		}),
		makeOrder(company, {
			displayNumber: 45,
			id: "d",
			payment: { status: "pending" },
			status: "awaiting_payment",
		}),
		makeOrder(company, {
			displayNumber: 46,
			id: "e",
			payment: { status: "partially_refunded" },
			refundedCents: 1000,
			status: "entregue",
		}),
	];
	await board(app);
	await expectInColumn(app, 42, "Recebido");
	await expectInColumn(app, 43, "Pronto");
	await expectInColumn(app, 45, "Aguardando pagamento");
	const finished = await boardColumn(app, "Finalizado");
	await expect(finished).toContainText("Entregue: 1 · Cancelado: 1");
	await expect(finished.locator("article")).toHaveCount(2);
	await expect(await boardColumn(app, "Problema")).toContainText("Sem pedidos");

	// Refunded, cancelled and unpaid orders do not count; the refunded part of the others is discounted.
	const metric = (label: string) => page.getByText(label, { exact: true }).locator("..");
	await expect(metric("Faturamento")).toContainText("R$ 65,00");
	await expect(metric("Ticket médio")).toContainText("R$ 21,67");
	// Nothing to change in an order that is waiting for payment or already finished.
	for (const number of [44, 45, 46])
		await expect(orderCard(app, number).getByRole("button", { name: "Atualizar status" })).toBeHidden();
});

test("loading, empty and failure are told apart", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.state(orders).orders = [];
	const release = app.api.hold("GET /orders");
	await board(app);
	await expect(page.getByText("Nenhum pedido ainda.")).toBeHidden();
	release();
	await expect(page.getByText("Nenhum pedido ainda.")).toBeVisible();

	const recover = app.api.fail("GET /orders", 500);
	await page.reload();
	await expect(
		page.getByRole("alert").filter({ hasText: "Não foi possível carregar os pedidos." }),
	).toBeVisible({
		timeout: 15_000,
	});
	recover();
	app.api.state(orders).orders = [makeOrder(app.company)];
	await press(page.getByRole("button", { exact: true, name: "Atualizar" }));
	await expect(page.getByText("Pedidos atualizados.")).toBeVisible();
	await expect(orderCard(app, 42)).toBeVisible();
});

test("a refresh that fails says so and keeps the orders on the screen", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await board(app);
	await expect(orderCard(app, 42)).toBeVisible();
	await settled(app);
	app.api.fail("GET /orders", 500);
	await press(page.getByRole("button", { exact: true, name: "Atualizar" }));
	await expect(page.getByText("Não foi possível atualizar os pedidos.")).toBeVisible({ timeout: 15_000 });
	await expect(
		page.getByRole("alert").filter({ hasText: "Não foi possível carregar os pedidos." }),
	).toBeVisible();
	await expect(orderCard(app, 42)).toBeVisible();
});

test("a new order appears by itself when the store is told about it", async ({ page }) => {
	const app = await openApp(page, { role: "manager" });
	await board(app);
	await expect(orderCard(app, 42)).toBeVisible();
	await settled(app);
	app.api
		.state(orders)
		.orders.unshift(makeOrder(app.company, { customerName: "Rita Nova", displayNumber: 50, id: "new" }));
	await expect(orderCard(app, 50)).toBeHidden();
	await app.events.emit("/orders/events", "orders-changed");
	await expect(orderCard(app, 50)).toContainText("Rita Nova");
	expect(await app.events.open("/orders/events")).toEqual([
		expect.stringContaining(`/orders/events?unitId=${app.unitId()}`),
	]);
});

test("search, dates and origin limit the board", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const { company } = app;
	const source = { campaign: null, content: "link_in_bio", medium: "social", source: "ig", term: null };
	const story = { ...source, content: "story", medium: "stories" };
	app.api.state(orders).orders = [
		makeOrder(company),
		makeOrder(company, {
			customerName: "Bruna Bio",
			displayNumber: 43,
			id: "b",
			origin: { first: source, last: source },
		}),
		makeOrder(company, {
			customerName: "Sara Story",
			displayNumber: 44,
			id: "c",
			origin: { first: story, last: story },
		}),
	];
	await board(app);
	await expect(orderCard(app, 44)).toBeVisible();

	await page.getByLabel("Buscar", { exact: true }).fill("bruna");
	await expect(orderCard(app, 42)).toBeHidden();
	await expect(orderCard(app, 43)).toBeVisible();
	await page.getByLabel("Buscar", { exact: true }).fill("");
	await expect(orderCard(app, 42)).toBeVisible();

	await choose(app, "Origem", "Instagram (qualquer link)");
	await expect(orderCard(app, 42)).toBeHidden();
	await expect(orderCard(app, 44)).toBeVisible();
	await choose(app, "Origem", "Link da bio do Instagram");
	await expect(orderCard(app, 44)).toBeHidden();
	await expect(orderCard(app, 43)).toBeVisible();
	await choose(app, "Origem", "Todas as origens");

	// The seeded orders are from another year: any two days of the calendar leave them out.
	await press(page.getByRole("button", { name: "Último expediente" }));
	const calendar = page.getByRole("dialog");
	await press(calendar.getByRole("button", { exact: true, name: "20" }));
	await press(calendar.getByRole("button", { exact: true, name: "10" }));
	await expect(page.getByText("Nenhum pedido ainda.")).toBeVisible();
	const { from, to } = Object.fromEntries(app.api.callsTo("GET /orders").at(-1)!.query);
	expect([from!.slice(-2), to!.slice(-2)]).toEqual(["10", "20"]);
});

test("the unit chosen in the menu limits the orders", async ({ page, isMobile }) => {
	const app = await openApp(page, { role: "owner", units: ["centro", "praia"] });
	app.api.state(orders).orders = [
		makeOrder(app.company),
		makeOrder(app.company, { displayNumber: 43, id: "b", unitId: app.unitId("praia"), unitName: "Praia" }),
	];
	await board(app);
	await expect(orderCard(app, 43)).toBeVisible();
	if (isMobile) await press(page.getByRole("button", { name: "Abrir menu" }));
	await choose(app, "Unidade selecionada", `${app.company.name} Praia`);
	if (isMobile) await press(page.getByRole("button", { name: "Fechar menu" }));
	await expect(orderCard(app, 42)).toBeHidden();
	await expect(orderCard(app, 43)).toBeVisible();
});

test("a kitchen account sees only its stages", async ({ page }) => {
	const app = await openApp(page, { role: "kitchen" });
	const { company } = app;
	app.api.state(orders).orders = [
		makeOrder(company),
		makeOrder(company, { displayNumber: 43, id: "b", status: "saiu_para_entrega" }),
		makeOrder(company, { displayNumber: 44, id: "c", status: "pronto" }),
	];
	await board(app);
	await expect(orderCard(app, 42)).toBeVisible();
	await expect(orderCard(app, 43)).toBeHidden();
	await expect(page.getByText("Faturamento")).toBeHidden();
	await expect(orderCard(app, 44).getByRole("button", { name: "Imprimir" })).toBeVisible();
	await expect(orderCard(app, 44).getByRole("button", { name: "Atribuir" })).toBeHidden();
	// The rest of the panel is closed to them.
	await app.goto("/admin/finance");
	await expect(page).toHaveURL(/\/admin\/orders\/?$/);
});

test("a courier sees only the orders given to them, without printing or filtering by origin", async ({
	page,
}) => {
	const app = await openApp(page, { role: "courier" });
	app.api.state(orders).orders = [
		makeOrder(app.company, { status: "pronto" }),
		makeOrder(app.company, {
			delivery: { courierId: "user", courierName: "Eu", id: "delivery" },
			displayNumber: 45,
			id: "d",
			status: "saiu_para_entrega",
		}),
	];
	await board(app);
	await expect(orderCard(app, 45)).toBeVisible();
	await expect(orderCard(app, 45).getByRole("button", { name: "Imprimir" })).toBeHidden();
	await expect(orderCard(app, 42)).toBeHidden();
	await expect(page.getByRole("button", { exact: true, name: "Origem" })).toBeHidden();
});

test("an account without a unit is told what to ask for", async ({ page }) => {
	const app = await openApp(page, { assignedUnits: [], role: "attendant" });
	await board(app);
	await expect(page.getByText("Seu usuário não está vinculado a nenhuma unidade.")).toBeVisible();
});

for (const role of ["customer", "visitor"] as const)
	test(`a ${role} is sent away from the panel`, async ({ page }) => {
		const app = await openApp(page, { role });
		await app.goto("/admin/orders");
		await expect(page).not.toHaveURL(/\/admin/);
		expect(app.api.callsTo("GET /orders")).toEqual([]);
	});

test("an order advances through every stage until it is delivered", async ({ page }) => {
	const app = await openApp(page, { role: "manager" });
	staffPickers(app, { couriers: false });
	await board(app);
	for (const [action, column] of [
		["Iniciar preparo", "Em preparo"],
		["Marcar como pronto", "Pronto"],
		["Saiu para entrega", "Saiu para entrega"],
		["Marcar como entregue", "Finalizado"],
	] as const) {
		const dialog = await openStatusModal(app);
		await press(dialog.getByRole("button", { exact: true, name: action }));
		await press(dialog.getByRole("button", { exact: true, name: "Atualizar" }));
		await expect(dialog).toBeHidden();
		await expectInColumn(app, 42, column);
	}
	expect(app.api.callsTo("PATCH /orders/{orderId}/status").map(call => call.body.status)).toEqual([
		"em_preparo",
		"pronto",
		"saiu_para_entrega",
		"entregue",
	]);
});

test("the details show the address, the notes, the options and how the total is made", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const source = { campaign: "natal", content: "link_in_bio", medium: "social", source: "ig", term: null };
	app.api.state(orders).orders = [
		makeOrder(app.company, {
			cashbackCentsRedeemed: 100,
			couponCode: "BEMVINDO10",
			couponType: "percent",
			couponValue: 10,
			discountCents: 200,
			fees: [
				{
					amountCents: 50,
					applicationScope: "order",
					configuredFixed: 50,
					configuredPercentage: 0,
					displayMode: "checkout_only",
					id: "fee",
					name: "Taxa de serviço",
				},
				{
					amountCents: 70,
					applicationScope: "order",
					configuredFixed: 70,
					configuredPercentage: 0,
					displayMode: "embedded",
					id: "hidden",
					name: "Taxa embutida",
				},
			],
			items: [
				makeItem({
					displayTotal: 2200,
					note: "Sem açúcar por cima",
					options: [
						{
							groupName: "Cobertura",
							id: "option",
							optionId: "option",
							optionName: "Queijo",
							priceDeltaCents: 100,
							quantity: 2,
						},
					],
				}),
			],
			origin: { first: source, last: source },
			problemReason: "Faltou o garfo",
			status: "problema",
			subtotal: 2200,
			total: 2450,
		}),
	];
	await board(app);
	await expect(orderCard(app, 42)).toContainText(/#42/);
	const dialog = page.getByRole("dialog", { name: "Resumo do pedido" });
	const open = () => press(orderCard(app, 42).getByRole("button", { name: "Ver detalhes" }).first());
	await open();
	await expect(dialog.getByRole("link", { name: "Abrir no mapa" })).toHaveAttribute(
		"href",
		/google\.com\/maps.*Rua%20das%20Flores/,
	);
	for (const text of [
		"4321",
		"Rua das Flores, 77",
		"Ref.: Portão azul",
		"Faltou o garfo",
		"Sem açúcar por cima",
		"Cobertura: 2× Queijo",
		"+R$ 2,00",
		"Taxa de serviço",
		"Desconto",
		"BEMVINDO10 · 10%",
		"−R$ 1,00",
		"R$ 24,50",
		"Instagram",
		"Link da Bio",
	])
		await expect(dialog).toContainText(text);
	await expect(dialog).not.toContainText("Taxa embutida");
	await page.keyboard.press("Escape");
	await expect(dialog).toBeHidden();
	await closesEveryWay(app, "Resumo do pedido", open, "Fechar");
});

test("the receipt is prepared with the data of the order, and a failure is told", async ({ page }) => {
	const app = await openApp(page, { role: "attendant" });
	await page.addInitScript(() => {
		Object.assign(window, { made: [] as string[] });
		const original = URL.createObjectURL.bind(URL);
		URL.createObjectURL = object => {
			(window as unknown as { made: string[] }).made.push((object as Blob).type);
			return original(object);
		};
	});
	await board(app);
	const print = orderCard(app, 42).getByRole("button", { name: "Imprimir" });
	await press(print);
	await expect
		.poll(() => page.evaluate(() => (window as unknown as { made: string[] }).made))
		.toContain("application/pdf");
	expect(app.api.callsTo("GET /orders/{orderId}/receipt").map(call => call.params.orderId)).toEqual([
		"order",
	]);

	app.api.fail("GET /orders/{orderId}/receipt", 500);
	app.expectProblem(/Receipt print failed/);
	await expect(print).toBeEnabled();
	await press(print);
	await dismissAlert(app, "Não foi possível preparar o recibo. Tente novamente.");
});
