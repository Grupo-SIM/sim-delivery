import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Caller } from "../support/api";
import * as create from "../support/factories";
import { prisma } from "../support/factories";
import { type Panel, startPanel } from "../support/panel";
import { type Row, readWorkbook, serialDate } from "../support/xlsx";

const TIME_ZONE = "America/Recife";
const APRIL = { endDate: "2026-04-30", startDate: "2026-04-01" };
const MAY = { endDate: "2026-05-31", startDate: "2026-05-01" };
const JUNE = { endDate: "2026-06-30", startDate: "2026-06-01" };
const JULY = { endDate: "2026-07-31", startDate: "2026-07-01" };
/** Wall clock time in Recife. */
const at = (time: string) => new Date(`2026-${time}-03:00`);

type Product = Awaited<ReturnType<typeof create.product>>;
interface Line {
	cost?: number;
	net?: number;
	product: Product;
	quantity?: number;
}
type Order = NonNullable<Parameters<typeof create.order>[1]>;
interface Sale extends Omit<Order, "items" | "payment"> {
	createdAt: Date;
	lines: Line[];
	payment?: Parameters<typeof create.payment>[1];
	timeline?: [status: string, time: Date][];
}

let panel: Panel;
/** Owner of the other company, signed in here. */
let stranger: Caller;
let catalog: Record<"juice" | "pizza", Product>;
let coupon: Awaited<ReturnType<typeof create.coupon>>;
const orders = {} as Record<"canceled" | "delivered" | "picked" | "unpaid", { displayNumber: number }>;

async function sell(
	place: { customer: Parameters<typeof create.order>[0]["customer"]; unit: { id: string } },
	{ lines, payment, timeline = [], ...data }: Sale,
) {
	const order = await create.order(place, { items: lines, ...data });
	for (const [index, { cost = null, net }] of lines.entries()) {
		const item = order.items.find(({ productId }) => productId === lines[index]!.product.id)!;
		await prisma.orderItem.update({
			data: { costCents: cost, netRevenueCents: net ?? item.total },
			where: { id: item.id },
		});
	}
	if (payment) await create.payment(order, payment);
	await prisma.orderStatusEvent.createMany({
		data: timeline.map(([status, createdAt]) => ({ createdAt, orderId: order.id, status })),
	});
	return order;
}
const paid = (confirmedAt: Date, data: object = {}) => ({ confirmedAt, status: "confirmed", ...data });

beforeAll(async () => {
	panel = await startPanel();
	const { company, courier, foreign, foreignUnit, otherUnit, owner, unit } = panel;
	stranger = await panel.api.signIn((await create.staff(foreign, "owner")).email);
	catalog = {
		juice: await create.product(company, { title: "Suco", units: [otherUnit] }),
		pizza: await create.product(company, { title: "Pizza & Cia", units: [unit] }),
	};
	const { juice, pizza } = catalog;
	const flour = await prisma.inventoryItem.create({
		data: { companyId: company.id, name: "Farinha", unit: "gram" },
	});
	await prisma.unitInventoryBalance.create({
		data: { averageCostCents: 150, inventoryItemId: flour.id, quantity: 10, unitId: unit.id },
	});
	await prisma.productRecipeIngredient.create({
		data: { inventoryItemId: flour.id, productId: pizza.id, quantity: 2 },
	});
	await prisma.deliveryZone.create({ data: { fee: 500, radiusKm: 3, unitId: otherUnit.id } });
	coupon = await create.coupon(company, { code: "JULHO" });
	const [ana, bia] = [
		await create.customer(company, { phone: "5581911111111", user: { name: "Ana" } }),
		await create.customer(company, { user: { name: "Bia" } }),
	];
	const [here, there] = [
		{ customer: ana, unit },
		{ customer: bia, unit: otherUnit },
	];

	// The first and the last hour of July in Recife. In UTC the last one is already August.
	const [first, last] = [at("07-01T00:30"), at("07-31T23:30")];
	orders.picked = await sell(here, {
		buyerFeeTotalCents: 99,
		couponId: coupon.id,
		createdAt: first,
		discountCents: 200,
		lines: [{ cost: 800, net: 1800, product: pizza, quantity: 2 }],
		payment: paid(first),
		status: "retirado",
		timeline: [
			["em_preparo", at("07-01T00:40")],
			["pronto", at("07-01T01:00")],
		],
	});
	const delivered = await sell(there, {
		addressId: (await create.address(bia)).id,
		createdAt: last,
		deliveryFee: 500,
		deliveryMethod: "delivery",
		lines: [{ product: juice }],
		payment: paid(last, { method: "credit_card" }),
		status: "entregue",
		timeline: [
			["saiu_para_entrega", at("07-31T23:40")],
			["entregue", at("07-31T23:55")],
		],
	});
	orders.delivered = delivered;
	await prisma.delivery.create({
		data: {
			companyId: company.id,
			courierId: courier.user.id,
			orderId: delivered.id,
			status: "entregue",
			unitId: otherUnit.id,
		},
	});
	orders.canceled = await sell(here, {
		createdAt: at("07-10T12:00"),
		lines: [{ cost: 300, product: pizza, quantity: 3 }],
		payment: paid(at("07-10T12:00")),
		status: "cancelado",
		timeline: [
			["em_preparo", at("07-10T12:10")],
			["cancelado", at("07-10T12:20")],
		],
	});

	// June: part of the sale belongs to coproducers, and half of it was refunded.
	await sell(here, {
		createdAt: at("06-10T12:00"),
		lines: [{ product: pizza }],
		payment: paid(at("06-10T12:00"), {
			coproductionCents: 150,
			netAmountCents: 950,
			sellerFeeCents: 50,
			status: "partially_refunded",
		}),
		refundedCents: 500,
		status: "retirado",
	});

	// May: one paid and still in the kitchen, and one cancelled without being paid. April: one never paid.
	const may = at("05-10T12:00");
	await sell(here, { createdAt: may, lines: [{ product: pizza }], payment: paid(may), status: "em_preparo" });
	await sell(here, {
		createdAt: may,
		lines: [{ product: pizza, quantity: 2 }],
		status: "cancelado",
		timeline: [["cancelado", may]],
	});
	orders.unpaid = await sell(here, {
		createdAt: at("04-10T12:00"),
		lines: [{ product: pizza, quantity: 5 }],
		status: "falta_de_pagamento",
	});

	await sell(here, {
		createdAt: new Date(),
		lines: [{ product: pizza, quantity: 4 }],
		payment: paid(new Date()),
		status: "recebido",
	});

	const strange = await create.product(foreign, { title: "Alheio", units: [foreignUnit] });
	await sell(
		{ customer: await create.customer(foreign, { user: { name: "Estranha" } }), unit: foreignUnit },
		{ createdAt: at("07-15T12:00"), lines: [{ product: strange }], status: "retirado" },
	);
	for (const [each, requestedById, time] of [
		[company, owner.user.id, "07-15T12:00"],
		[foreign, owner.user.id, "08-15T12:00"],
	] as const)
		await prisma.withdrawal.create({
			data: {
				companyId: each.id,
				createdAt: at(time),
				grossAmountCents: 100,
				pixKey: "x",
				requestedById,
				status: "COMPLETED",
			},
		});
}, 90_000);
afterAll(() => panel?.stop());

const summary = "GET /reports/summary";
const bestSellers = "GET /reports/best-sellers";
const dashboard = "GET /reports/dashboard-analytics";
const financial = "GET /reports/financial";
const business = "GET /reports/business";
const profitability = "GET /reports/product-profitability";
const spreadsheet = "GET /reports/export";

const ask = (caller: Caller, name: string, query: Record<string, string>, timeZone = TIME_ZONE) =>
	caller.call(name, { headers: { "x-time-zone": timeZone }, query });
/** Body of a report of July. */
const july = async (caller: Caller, name: string, query: Record<string, string> = {}) =>
	(await ask(caller, name, { ...JULY, ...query })).body;

test.each([
	summary,
	bestSellers,
	dashboard,
	financial,
	business,
	profitability,
	spreadsheet,
])("%s is only for who manages the company and the unit", async name => {
	const { api, attendant, courier, customer, manager, otherUnit, statuses, unit } = panel;
	const kitchen = await api.as("kitchen", { units: [unit] });
	expect(await statuses(name, { query: JULY }, attendant, kitchen, courier, customer, stranger)).toEqual([
		401, 403, 403, 403, 403, 403,
	]);
	expect((await ask(manager, name, { ...JULY, unitId: otherUnit.id })).status).toBe(403);
	expect((await ask(manager, name, { period: "decade" })).status).toBe(422);
});

describe("report errors", () => {
	test("invalid dates and time zones get their own code, also on export", async () => {
		const { owner } = panel;
		for (const query of [
			{ endDate: "2026-07-32", startDate: "2026-07-01" },
			{ endDate: "2026-07-01", startDate: "2026-07-02" },
			{ startDate: "amanhã" },
		])
			expect(await owner.call("GET /reports/summary", { query })).toMatchObject({
				body: { error: "INVALID_REPORT_DATE" },
				status: 422,
			});
		expect(
			await owner.call(spreadsheet, { query: { endDate: "2026-07-31", startDate: "2026-07-01" } }),
		).not.toMatchObject({ body: { error: "INVALID_REPORT_DATE" } });
		expect(
			await owner.call("GET /reports/summary", {
				headers: { "x-time-zone": "Mars/Olympus" },
				query: JULY,
			}),
		).toMatchObject({ body: { error: "INVALID_REPORT_TIME_ZONE" }, status: 422 });
		expect(
			await owner.call(spreadsheet, {
				query: { ...JULY, timezone: "Mars/Olympus" },
			}),
		).toMatchObject({ body: { error: "INVALID_REPORT_TIME_ZONE" }, status: 422 });
	});
});

describe("GET /reports/summary", () => {
	test("sums what was sold in the period, without the fees of the buyer", async () => {
		expect(await ask(panel.owner, summary, JULY)).toMatchObject({
			body: {
				averageOrderValue: 1650,
				grossProfitCents: 1000,
				knownCostCents: 800,
				knownNetRevenueCents: 1800,
				orderCount: 2,
				totalRevenue: 3300,
				unknownCostRevenueCents: 1000,
			},
			status: 200,
		});
		// Paid and still being prepared counts; cancelled or never paid does not.
		expect((await ask(panel.owner, summary, MAY)).body).toMatchObject({ orderCount: 1, totalRevenue: 1000 });
		expect((await ask(panel.owner, summary, APRIL)).body).toMatchObject({ orderCount: 0, totalRevenue: 0 });
	});

	test("the days are the ones of who asks", async () => {
		expect((await ask(panel.owner, summary, JULY, "UTC")).body).toMatchObject({
			orderCount: 1,
			totalRevenue: 1800,
		});
	});

	test("deducts the share of the coproducers from the revenue", async () => {
		expect((await ask(panel.owner, summary, JUNE)).body).toMatchObject({
			orderCount: 1,
			totalRevenue: 800,
		});
	});

	test("the period may be today or since the last withdrawal of the company", async () => {
		const { owner } = panel;
		expect((await ask(owner, summary, { period: "today" })).body).toMatchObject({
			orderCount: 1,
			totalRevenue: 4000,
		});
		expect((await ask(owner, summary, { period: "sinceLastWithdrawal" })).body).toMatchObject({
			orderCount: 2,
			totalRevenue: 5500,
		});
	});

	test("a manager, or who chooses a unit, sees only it", async () => {
		const { foreignUnit, manager, otherUnit, owner } = panel;
		expect(await july(manager, summary)).toMatchObject({ orderCount: 1, totalRevenue: 1800 });
		expect(await july(owner, summary, { unitId: otherUnit.id })).toMatchObject({
			orderCount: 1,
			totalRevenue: 1500,
		});
		expect(await july(owner, summary, { unitId: foreignUnit.id })).toMatchObject({
			orderCount: 0,
			totalRevenue: 0,
		});
	});
});

describe("GET /reports/best-sellers", () => {
	test("ranks the products by quantity, within the units of who asks", async () => {
		const { manager, otherUnit, owner } = panel;
		const { juice, pizza } = catalog;
		const answered = await ask(owner, bestSellers, JULY);
		expect(answered).toMatchObject({
			body: [
				{ grossProfitCents: 1000, productId: pizza.id, totalQuantity: 2, totalRevenue: 2000 },
				{ productId: juice.id, totalQuantity: 1, totalRevenue: 1000, unknownCostRevenueCents: 1000 },
			],
			status: 200,
		});
		expect(answered.body).toHaveLength(2);
		const names = async (...args: Parameters<typeof july>) =>
			(await july(...args)).map(({ productName }: { productName: string }) => productName);
		expect(await names(manager, bestSellers)).toEqual(["Pizza & Cia"]);
		expect(await names(owner, bestSellers, { unitId: otherUnit.id })).toEqual(["Suco"]);
	});
});

describe("GET /reports/dashboard-analytics", () => {
	test("counts the orders by the chosen interval, and the deliveries by distance", async () => {
		const { manager, otherUnit, owner } = panel;
		const { body, status } = await ask(owner, dashboard, { ...JULY, groupBy: "dayOfMonth" });
		expect({ body, status }).toMatchObject({
			body: {
				deliveryRadiusPerformance: [
					{
						deliveryFee: 500,
						orderCount: 1,
						radiusKm: 3,
						totalRevenue: 1500,
						unitId: otherUnit.id,
						unitName: otherUnit.name,
					},
				],
				groupBy: "dayOfMonth",
			},
			status: 200,
		});
		const counted = ({ ordersByPeriod }: { ordersByPeriod: { label: string; orderCount: number }[] }) =>
			ordersByPeriod.filter(({ orderCount }) => orderCount).map(({ label }) => label);
		expect(body.ordersByPeriod).toHaveLength(31);
		expect(counted(body)).toEqual(["1", "31"]);
		// 1 July 2026 was a Wednesday and 31 July a Friday.
		expect(counted(await july(owner, dashboard, { groupBy: "dayOfWeek" }))).toEqual(["Qua", "Sex"]);
		const own = await july(manager, dashboard, { groupBy: "dayOfMonth" });
		expect(counted(own)).toEqual(["1"]);
		expect(own.deliveryRadiusPerformance).toEqual([]);
		expect((await ask(owner, dashboard, { ...JULY, groupBy: "minute" })).status).toBe(422);
	});
});

describe("GET /reports/financial", () => {
	test("tells the revenue, where it came from and what was lost by cancelling", async () => {
		const { body, status } = await ask(panel.owner, financial, { ...JULY, groupBy: "dayOfMonth" });
		expect(status).toBe(200);
		expect(body).toMatchObject({
			cancellation: {
				byStage: [{ lostRevenueCents: 3000, orderCount: 1, stage: "em_preparo" }],
				canceledOrderCount: 1,
				lostRevenueCents: 3000,
				wastedCostCents: 300,
			},
			paymentAbandonment: { abandonedOrderCount: 0 },
			summary: {
				averageOrderValue: 1650,
				deliveryFeeCents: 500,
				discountCents: 200,
				grossProfitCents: 1000,
				grossRevenueCents: 3500,
				knownCostCents: 800,
				netRevenueCents: 2800,
				orderCount: 2,
			},
		});
		const row = (method: string, netRevenueCents: number) => ({ method, netRevenueCents, orderCount: 1 });
		const { delivery, payment } = body.distribution;
		expect(payment).toHaveLength(2);
		expect(payment).toEqual(expect.arrayContaining([row("pix", 1800), row("credit_card", 1000)]));
		expect(delivery).toHaveLength(2);
		expect(delivery).toEqual(expect.arrayContaining([row("pickup", 1800), row("delivery", 1000)]));
		const { trend } = body;
		expect([trend[0], trend[30]]).toMatchObject([
			{ label: "1", netRevenueCents: 1800 },
			{ label: "31", netRevenueCents: 1000 },
		]);
	});

	test("the share of the coproducers and the refund leave the revenue", async () => {
		const { body } = await ask(panel.owner, financial, JUNE);
		expect(body.summary).toMatchObject({
			coproductionCents: 75,
			netRevenueCents: 400,
			orderCount: 1,
			refundedCents: 400,
		});
	});

	test("an order cancelled without being paid is an abandonment, not a cancellation", async () => {
		expect((await ask(panel.owner, financial, MAY)).body).toMatchObject({
			cancellation: { canceledOrderCount: 0, lostRevenueCents: 0 },
			paymentAbandonment: {
				abandonedOrderCount: 1,
				abandonedValueCents: 2000,
				averageAbandonedTicket: 2000,
			},
			summary: { netRevenueCents: 1000, orderCount: 1 },
		});
	});

	test("a manager, or who chooses a unit, sees only it", async () => {
		const { foreignUnit, manager, otherUnit, owner } = panel;
		expect(await july(manager, financial)).toMatchObject({
			cancellation: { canceledOrderCount: 1 },
			summary: { deliveryFeeCents: 0, netRevenueCents: 1800, orderCount: 1 },
		});
		expect(await july(owner, financial, { unitId: otherUnit.id })).toMatchObject({
			cancellation: { canceledOrderCount: 0 },
			summary: { netRevenueCents: 1000, orderCount: 1 },
		});
		expect((await july(owner, financial, { unitId: foreignUnit.id })).summary.orderCount).toBe(0);
	});
});

describe("GET /reports/business", () => {
	test("compares units, customers, coupons and who worked", async () => {
		const { courier, otherUnit, owner, unit } = panel;
		const { body, status } = await ask(owner, business, JULY);
		expect({ body, status }).toMatchObject({
			body: {
				cooks: [],
				couriers: [
					{
						averageMinutes: 15,
						deliveryFeeCents: 500,
						orderCount: 1,
						orders: [{ displayNumber: orders.delivered.displayNumber, minutes: 15 }],
						userId: courier.user.id,
					},
				],
				customers: { newCustomers: 1, ordersPerCustomer: 1, returningCustomers: 1 },
				discounts: {
					couponOrderCount: 1,
					discountCents: 200,
					topCoupons: [{ code: "JULHO", discountCents: 200, orderCount: 1, revenueCents: 1800 }],
				},
				operations: { averageDeliveryMinutes: 15, averagePrepMinutes: 20 },
				units: [
					{ canceledOrderCount: 1, netRevenueCents: 1800, orderCount: 1, unitId: unit.id },
					{ canceledOrderCount: 0, netRevenueCents: 1500, orderCount: 1, unitId: otherUnit.id },
				],
			},
			status: 200,
		});
		expect(body.units).toHaveLength(2);
		const busy = body.operations.peaks.byHourOfDay.filter((row: { orderCount: number }) => row.orderCount);
		expect(busy.map(({ label }: { label: string }) => label)).toEqual(["0", "23"]);
	});

	test("a manager, or who chooses a unit, sees only it", async () => {
		const { manager, otherUnit, owner, unit } = panel;
		const seen = async (...args: Parameters<typeof july>) => {
			const { couriers, units } = await july(...args);
			return [units.map(({ unitId }: { unitId: string }) => unitId), couriers.length];
		};
		expect(await seen(manager, business)).toEqual([[unit.id], 0]);
		expect(await seen(owner, business, { unitId: otherUnit.id })).toEqual([[otherUnit.id], 1]);
	});
});

describe("GET /reports/product-profitability", () => {
	test("puts what was sold next to what the recipe costs now", async () => {
		const { owner } = panel;
		const { body, status } = await ask(owner, profitability, JULY);
		expect({ body, status }).toMatchObject({
			body: [
				{
					grossProfitCents: 1000,
					hasRecipe: true,
					ingredients: [{ costCents: 300, name: "Farinha", quantity: 2, unitCostCents: 150 }],
					productId: catalog.pizza.id,
					theoreticalCostCents: 300,
					theoreticalProfitCents: 700,
					totalQuantity: 2,
					totalRevenue: 2000,
					wastedCostCents: 300,
				},
				{ hasRecipe: false, productId: catalog.juice.id, theoreticalCostCents: null, totalRevenue: 1000 },
			],
			status: 200,
		});
		expect(body).toHaveLength(2);
	});

	test("a manager sees only the products of the unit, and a chosen unit only its sales", async () => {
		const { manager, otherUnit, owner } = panel;
		const sold = async (...args: Parameters<typeof july>) =>
			(await july(...args))
				.filter(({ totalQuantity }: { totalQuantity: number }) => totalQuantity)
				.map(({ productId }: { productId: string }) => productId);
		expect(
			(await july(manager, profitability)).map(({ productId }: { productId: string }) => productId),
		).toEqual([catalog.pizza.id]);
		expect(await sold(owner, profitability, { unitId: otherUnit.id })).toEqual([catalog.juice.id]);
	});
});

describe("GET /reports/export", () => {
	/** Sheets of the downloaded file. The time zone goes in the address, because it is a plain download. */
	async function downloaded(caller: Caller, query: Record<string, string>) {
		const { response, status } = await caller.call(spreadsheet, {
			query: { timezone: TIME_ZONE, ...query },
		});
		const sheets = readWorkbook(Buffer.from(await response.arrayBuffer()));
		return { headers: response.headers, sheet: (name: string) => sheets.get(name)!, sheets, status };
	}
	/** Value next to a label of a sheet made of "label, value" rows. */
	const valueOf = (rows: Row[], label: string) => rows.find(([first]) => first === label)?.[1];
	/** Rows below the header, by the name of each column. */
	const table = ([header, ...rows]: Row[]) =>
		rows.map(row => Object.fromEntries(header!.map((name, index) => [name, row[index] ?? null])));

	test("brings the same numbers of the panel, in a file the browser saves", async () => {
		const { courier, otherUnit, owner, unit } = panel;
		const { headers, sheet, sheets, status } = await downloaded(owner, JULY);
		expect(status).toBe(200);
		expect(headers.get("content-type")).toBe(
			"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
		);
		expect(headers.get("content-disposition")).toMatch(
			/^attachment; filename="relatorio-\d{4}-\d\d-\d\d\.xlsx"$/,
		);
		expect([...sheets.keys()]).toEqual([
			"Financeiro",
			"Resumo",
			"Mais vendidos",
			"Por hora do dia",
			"Por dia da semana",
			"Por dia do mês",
			"Por mês",
			"Por trimestre",
			"Por ano",
			"Entregadores",
			"Cozinheiros",
			"Raio de entrega",
			"Pedidos",
			"Pedidos cancelados",
			"Pedidos não pagos",
		]);
		expect(sheet("Resumo")).toEqual([
			["Indicador", "Valor"],
			["Início do período", serialDate("2026-07-01T00:00")],
			["Fim do período", serialDate("2026-07-31T00:00")],
			["Faturamento", 33],
			["Pedidos", 2],
			["Ticket médio", 16.5],
		]);
		const money = sheet("Financeiro");
		expect(
			["Faturamento bruto", "Descontos", "Frete", "Custos conhecidos", "Receita perdida"].map(label =>
				valueOf(money, label),
			),
		).toEqual([35, 2, 5, 8, 30]);
		expect(valueOf(money, "Receita líquida (após coprodução)")).toBe(28);
		expect(money).toContainEqual(["PIX", 1, 18]);
		expect(money).toContainEqual(["Cartão de crédito", 1, 10]);
		expect(money).toContainEqual(["JULHO", 1, 2]);
		expect(sheet("Mais vendidos")).toEqual([
			["Produto", "Quantidade", "Receita"],
			["Pizza & Cia", 2, 20],
			["Suco", 1, 10],
		]);
		expect(sheet("Por dia do mês").filter(([, count]) => count === 1)).toEqual([
			["1", 1],
			["31", 1],
		]);
		expect(sheet("Raio de entrega").slice(1)).toEqual([[otherUnit.name, "≤ 3 km", 5, 1, 15]]);
		expect(sheet("Entregadores")).toContainEqual([
			courier.user.name,
			`#${orders.delivered.displayNumber}`,
			serialDate("2026-07-31T23:30"),
			"Boa Vista - Rua Dois, 20",
			15,
			5,
			"15 min",
		]);
		expect(table(sheet("Pedidos"))).toMatchObject([
			{
				Cliente: "Bia",
				Data: serialDate("2026-07-31T23:30"),
				Itens: "1x Suco",
				Método: "Entrega",
				Pedido: orders.delivered.displayNumber,
				"Taxa de entrega": 5,
				Total: 15,
				Unidade: otherUnit.name,
				"Valor líquido": 10,
			},
			{
				Cliente: "Ana",
				Cupom: "JULHO",
				Data: serialDate("2026-07-01T00:30"),
				Desconto: 2,
				Itens: "2x Pizza & Cia",
				Método: "Retirada",
				Pedido: orders.picked.displayNumber,
				Subtotal: 20,
				Telefone: "5581911111111",
				Total: 18,
				Unidade: unit.name,
			},
		]);
		expect(table(sheet("Pedidos cancelados"))).toMatchObject([
			{ Pedido: orders.canceled.displayNumber, Total: 30 },
		]);
		expect(table(sheet("Pedidos não pagos"))).toEqual([]);
		expect(JSON.stringify([...sheets])).not.toContain("Estranha");
	});

	test("the orders never paid, the coproduction and the refund have their places", async () => {
		const { owner } = panel;
		const april = await downloaded(owner, APRIL);
		expect(table(april.sheet("Pedidos não pagos"))).toMatchObject([
			{ Itens: "5x Pizza & Cia", Pedido: orders.unpaid.displayNumber, Total: 50 },
		]);
		const june = (await downloaded(owner, JUNE)).sheet("Financeiro");
		expect(valueOf(june, "Coprodução")).toBe(0.75);
		expect(valueOf(june, "Receita líquida (após coprodução)")).toBe(4);
	});

	test("a manager, or who chooses a unit, downloads only it", async () => {
		const { foreignUnit, manager, otherUnit, owner } = panel;
		const buyers = async (caller: Caller, query: Record<string, string> = {}) => {
			const { sheet, sheets } = await downloaded(caller, { ...JULY, ...query });
			const everything = JSON.stringify([...sheets]);
			return [
				table(sheet("Pedidos")).map(({ Cliente }) => Cliente),
				["Ana", "Bia", "Suco", otherUnit.name].filter(name => everything.includes(name)),
			];
		};
		expect(await buyers(manager)).toEqual([["Ana"], ["Ana"]]);
		expect(await buyers(owner, { unitId: otherUnit.id })).toEqual([["Bia"], ["Bia", "Suco", otherUnit.name]]);
		expect(await buyers(owner, { unitId: foreignUnit.id })).toEqual([[], []]);
	});
});
