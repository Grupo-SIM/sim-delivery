import { describe, expect, test } from "bun:test";
import { inflateRawSync } from "node:zlib";
import {
	ExportReports,
	GetBestSellers,
	GetBusinessMetrics,
	GetDashboardAnalytics,
	GetFinancialAnalytics,
	GetProductProfitability,
	GetRevenueSummary,
} from "../../src/modules/reports/useCases";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

const TIME_ZONE = "America/Recife";
const JULY = { endDate: "2026-07-31", startDate: "2026-07-01" };
/** Wall-clock time in Recife. */
const at = (time: string) => new Date(`2026-${time}-03:00`);
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

const currentYear = () =>
	Number(new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, year: "numeric" }).format());

interface Row {
	id: string;
}
type Product = Awaited<ReturnType<typeof create.product>>;
interface Sale
	extends Omit<NonNullable<Parameters<typeof create.order>[1]>, "customer" | "items" | "payment" | "unit"> {
	customer?: Row & { companyId: string };
	/** `cost: null` = the product had no known cost when sold; `net` defaults to the full price. */
	lines?: { cost?: number | null; name?: string; net?: number | null; product: Product; quantity?: number }[];
	payment?: Parameters<typeof create.payment>[1];
	status?: string;
	timeline?: [status: string, time: Date][];
	unit?: Row;
}

async function store() {
	const company = await create.company();
	const [unit, second] = [
		await create.unit(company, { name: "Centro" }),
		await create.unit(company, { name: "Praia" }),
	];
	const product = await create.product(company, { title: "Pizza", units: [unit, second] });
	const customer = await create.customer(company);
	const sell = async ({ lines = [], payment, timeline = [], ...sale }: Sale = {}) => {
		const { customer: buyer = customer, unit: soldAt = unit, ...data } = sale;
		const order = await create.order(
			{ customer: buyer, unit: soldAt },
			{ createdAt: at("07-10T12:00"), items: lines, status: "entregue", ...data },
		);
		for (const [index, { cost = null, name, net, product }] of lines.entries()) {
			const item = order.items.filter(each => each.productId === product.id)[0] ?? order.items[index]!;
			await prisma.orderItem.update({
				data: { costCents: cost, netRevenueCents: net === undefined ? item.total : net, productName: name },
				where: { id: item.id },
			});
		}
		if (payment) await create.payment(order, payment);
		await prisma.orderStatusEvent.createMany({
			data: timeline.map(([status, createdAt]) => ({ createdAt, orderId: order.id, status })),
		});
		return order;
	};
	return { company, customer, product, second, sell, unit };
}
const withdrawal = async (company: Row, createdAt: Date, data: { status?: string; unitId?: string } = {}) =>
	prisma.withdrawal.create({
		data: {
			companyId: company.id,
			createdAt,
			grossAmountCents: 100,
			pixKey: "x",
			requestedById: (await create.staff(company, "owner")).id,
			status: "COMPLETED",
			...data,
		},
	});

describe("revenue summary", () => {
	const summary = (company: Row | null, query = {}, unitIds?: string[]) =>
		new GetRevenueSummary(prisma).execute(company?.id ?? null, { ...JULY, ...query }, unitIds, TIME_ZONE);

	test("counts completed orders and those already paid, never cancelled or unpaid ones", async () => {
		const { company, sell } = await store();
		await sell({ subtotal: 1000 });
		await sell({ status: "retirado", subtotal: 2000 });
		await sell({
			buyerFeeTotalCents: 50,
			payment: { status: "confirmed" },
			status: "em_preparo",
			subtotal: 4000,
		});
		await sell({ payment: { status: "pending" }, status: "awaiting_payment", subtotal: 8000 });
		await sell({ payment: { status: "confirmed" }, status: "cancelado", subtotal: 8000 });
		await sell({ status: "falta_de_pagamento", subtotal: 8000 });
		expect(await summary(company)).toMatchObject({
			averageOrderValue: 2333,
			orderCount: 3,
			totalRevenue: 7000,
		});
	});

	test("the period follows the time zone and includes its first and last minutes", async () => {
		const { company, sell } = await store();
		for (const [time, subtotal] of [
			["06-30T23:59", 1],
			["07-01T00:00", 10],
			["07-31T23:59", 100],
			["08-01T00:00", 1000],
		] as const)
			await sell({ createdAt: at(time), subtotal });
		expect((await summary(company)).totalRevenue).toBe(110);
	});

	test("the margin uses only items with a known cost", async () => {
		const { company, product, sell } = await store();
		expect(await summary(company)).toMatchObject({
			grossMarginPercent: null,
			orderCount: 0,
			totalRevenue: 0,
		});
		await sell({ lines: [{ cost: 250, net: 800, product }] });
		await sell({ lines: [{ cost: null, net: 700, product }] });
		await sell({ lines: [{ cost: 0, net: null, product }] });
		await sell({ lines: [{ cost: null, net: null, product }] });
		expect(await summary(company)).toMatchObject({
			grossMarginPercent: (1550 / 1800) * 100,
			grossProfitCents: 1550,
			knownCostCents: 250,
			knownNetRevenueCents: 1800,
			unknownCostRevenueCents: 1700,
		});
	});

	test("shows only the company, the chosen unit or the permitted units", async () => {
		const { company, second, sell, unit } = await store();
		const other = await store();
		await sell({ subtotal: 10 });
		await sell({ subtotal: 100, unit: second });
		await other.sell({ subtotal: 1000 });
		const revenue = async (...args: Parameters<typeof summary>) => (await summary(...args)).totalRevenue;
		expect(await revenue(company)).toBe(110);
		expect(await revenue(company, { unitId: unit.id })).toBe(10);
		expect(await revenue(company, {}, [second.id])).toBe(100);
		expect(await revenue(null)).toBeGreaterThanOrEqual(1110);
	});

	test("since the last withdrawal ignores refused ones and, for a unit, those of other units", async () => {
		const { company, second, sell, unit } = await store();
		const other = await store();
		const query = { endDate: undefined, period: "sinceLastWithdrawal", startDate: undefined };
		await sell({ createdAt: daysAgo(9), subtotal: 1 });
		await sell({ createdAt: daysAgo(5), subtotal: 10 });
		await sell({ createdAt: daysAgo(1), subtotal: 100 });
		expect((await summary(company, query)).totalRevenue).toBe(111);
		await withdrawal(company, daysAgo(7), { unitId: unit.id });
		await withdrawal(company, daysAgo(3), { unitId: second.id });
		await withdrawal(company, daysAgo(0.5), { status: "REJECTED" });
		await withdrawal(other.company, daysAgo(0.5));
		expect((await summary(company, query)).totalRevenue).toBe(100);
		expect((await summary(company, { ...query, unitId: unit.id })).totalRevenue).toBe(110);
	});
});

describe("best sellers", () => {
	const ranking = (company: Row | null, limit?: number | null, query = {}, unitIds?: string[]) =>
		new GetBestSellers(prisma).execute(company?.id ?? null, { ...JULY, ...query }, limit, unitIds, TIME_ZONE);

	test("ranks by quantity sold, up to the limit", async () => {
		const { company, product, sell } = await store();
		const drink = await create.product(company, { basePriceCents: 100, title: "Suco" });
		await sell({ lines: [{ product }, { product: drink, quantity: 3 }] });
		await sell({ lines: [{ product: drink, quantity: 2 }] });
		await sell({ lines: [{ product, quantity: 50 }], status: "cancelado" });
		await sell({ createdAt: at("08-01T00:00"), lines: [{ product, quantity: 50 }] });
		const rows = [
			{ productName: "Suco", totalQuantity: 5, totalRevenue: 500 },
			{ productName: "Pizza", totalQuantity: 1, totalRevenue: 1000 },
		];
		expect(await ranking(company)).toMatchObject(rows);
		expect(await ranking(company, 1)).toMatchObject([rows[0]!]);
		expect(await ranking(company, null)).toHaveLength(2);
	});

	test("a sale without a known cost does not count as profit", async () => {
		const { company, product, sell } = await store();
		const drink = await create.product(company, { title: "Suco" });
		await sell({ lines: [{ cost: 400, net: 900, product, quantity: 2 }] });
		await sell({ lines: [{ cost: null, net: 1000, product }] });
		await sell({ lines: [{ cost: null, net: 1000, product: drink }] });
		expect(await ranking(company)).toMatchObject([
			{
				grossMarginPercent: (500 / 900) * 100,
				grossProfitCents: 500,
				knownCostCents: 400,
				knownNetRevenueCents: 900,
				totalRevenue: 3000,
				unknownCostRevenueCents: 1000,
			},
			{
				grossMarginPercent: null,
				grossProfitCents: 0,
				knownNetRevenueCents: 0,
				unknownCostRevenueCents: 1000,
			},
		]);
	});

	test("shows only the company, the chosen unit or the permitted units", async () => {
		const { company, product, second, sell, unit } = await store();
		const other = await store();
		await sell({ lines: [{ product }] });
		await sell({ lines: [{ product, quantity: 2 }], unit: second });
		await other.sell({ lines: [{ product: other.product, quantity: 9 }] });
		expect(await ranking(company)).toMatchObject([{ productId: product.id, totalQuantity: 3 }]);
		expect(await ranking(company, 10, { unitId: unit.id })).toMatchObject([{ totalQuantity: 1 }]);
		expect(await ranking(company, 10, {}, [second.id])).toMatchObject([{ totalQuantity: 2 }]);
		expect((await ranking(null, null)).map(row => row.productId)).toEqual(
			expect.arrayContaining([product.id, other.product.id]),
		);
	});
});

describe("product profitability", () => {
	const report = (company: Row | null, query = {}, unitIds?: string[]) =>
		new GetProductProfitability(prisma).execute(
			company?.id ?? null,
			{ ...JULY, ...query },
			unitIds,
			TIME_ZONE,
		);
	/** Ingredient of the product, with its average cost at each unit. */
	async function ingredient(
		company: Row,
		product: Row,
		name: string,
		quantity: number,
		costs: [Row, number][],
	) {
		const item = await prisma.inventoryItem.create({ data: { companyId: company.id, name, unit: "gram" } });
		await prisma.unitInventoryBalance.createMany({
			data: costs.map(([unit, averageCostCents]) => ({
				averageCostCents,
				inventoryItemId: item.id,
				unitId: unit.id,
			})),
		});
		await prisma.productRecipeIngredient.create({
			data: { inventoryItemId: item.id, productId: product.id, quantity },
		});
	}

	test("the recipe costs the average of the units the caller sees, or the cost of the chosen unit", async () => {
		const { company, product, second, unit } = await store();
		await ingredient(company, product, "Queijo", 2, [
			[unit, 100],
			[second, 200],
		]);
		await ingredient(company, product, "Massa", 1, [
			[unit, 50],
			[second, 100],
		]);
		const cost = async (...args: Parameters<typeof report>) =>
			(await report(...args))[0]!.theoreticalCostCents;
		expect(await cost(company, { unitId: unit.id })).toBe(250);
		expect(await cost(company, {}, [second.id])).toBe(500);
		const [row] = await report(company);
		expect(row).toMatchObject({
			hasRecipe: true,
			priceCents: 1000,
			theoreticalCostCents: 375,
			theoreticalMarginPercent: 62.5,
			theoreticalProfitCents: 625,
		});
		expect(
			Object.fromEntries(row!.ingredients.map(each => [each.name, [each.costCents, each.costSharePercent]])),
		).toEqual({ Massa: [75, 20], Queijo: [300, 80] });
	});

	test("an ingredient never bought costs nothing, and a free product has no margin", async () => {
		const { company, product } = await store();
		await ingredient(company, product, "Queijo", 2, []);
		await prisma.product.update({ data: { basePriceCents: 0 }, where: { id: product.id } });
		expect(await report(company)).toMatchObject([
			{
				ingredients: [{ costCents: 0, costSharePercent: 0 }],
				theoreticalCostCents: 0,
				theoreticalMarginPercent: null,
				theoreticalProfitCents: 0,
			},
		]);
	});

	test("the price at a unit is the promotion, then the unit price, then the catalog price", async () => {
		const { company, product, unit } = await store();
		const price = async (query = {}) => (await report(company, query))[0]!.priceCents;
		const change = (data: object) =>
			prisma.unitProduct.updateMany({ data, where: { productId: product.id, unitId: unit.id } });
		expect(await price({ unitId: unit.id })).toBe(1000);
		await change({ priceCentsOverride: 900 });
		expect(await price({ unitId: unit.id })).toBe(900);
		await change({ promotionalPriceCents: 800 });
		expect(await price({ unitId: unit.id })).toBe(800);
		expect(await price()).toBe(1000);
		const elsewhere = await create.unit(company);
		expect(await price({ unitId: elsewhere.id })).toBe(1000);
	});

	test("what was cancelled counts as waste, not as sale", async () => {
		const { company, product, sell } = await store();
		await create.product(company, { title: "Parado" });
		await sell({ lines: [{ cost: 400, product }] });
		await sell({ lines: [{ cost: 300, product }], status: "cancelado" });
		await sell({ createdAt: at("08-01T00:00"), lines: [{ cost: 300, product }], status: "cancelado" });
		expect(await report(company)).toMatchObject([
			{
				grossProfitCents: 600,
				knownCostCents: 400,
				productName: "Pizza",
				totalQuantity: 1,
				wastedCostCents: 300,
			},
			{ hasRecipe: false, productName: "Parado", totalQuantity: 0, wastedCostCents: 0 },
		]);
	});

	test("a renamed product keeps the sales made under the old name", async () => {
		const { company, product, sell } = await store();
		await sell({ lines: [{ cost: 400, name: "Pizza antiga", product, quantity: 2 }] });
		await sell({ lines: [{ cost: 200, product }] });
		expect(await report(company)).toMatchObject([
			{
				grossMarginPercent: 80,
				grossProfitCents: 2400,
				knownCostCents: 600,
				knownNetRevenueCents: 3000,
				productName: "Pizza",
				totalQuantity: 3,
				totalRevenue: 3000,
			},
		]);
	});

	test("a product deleted from the catalog still shows what it sold and wasted", async () => {
		const { company, product, sell } = await store();
		await sell({ lines: [{ cost: 400, product }] });
		await sell({ lines: [{ cost: 300, product }], status: "cancelado" });
		await sell({ lines: [{ product: await create.product(company, { title: "Suco" }), quantity: 2 }] });
		await prisma.product.deleteMany({ where: { companyId: company.id } });
		expect(await report(company)).toMatchObject([
			{ priceCents: null, productName: "Suco", totalRevenue: 2000, wastedCostCents: 0 },
			{ grossProfitCents: 600, priceCents: null, productName: "Pizza", wastedCostCents: 300 },
		]);
	});

	test("shows only the company's products and, for a unit manager, those of their units", async () => {
		const { company, product, second } = await store();
		const other = await store();
		const exclusive = await create.product(company, { units: [second] });
		const ids = async (...args: Parameters<typeof report>) =>
			(await report(...args)).map(row => row.productId);
		expect((await ids(company)).sort()).toEqual([product.id, exclusive.id].sort());
		expect(await ids(company, {}, [(await create.unit(company)).id])).toEqual([]);
		expect((await ids(company, {}, [second.id])).sort()).toEqual([product.id, exclusive.id].sort());
		expect(await ids(null)).toEqual(expect.arrayContaining([product.id, other.product.id]));
	});
});

describe("financial analytics", () => {
	const report = (company: Row | null, query = {}, unitIds?: string[]) =>
		new GetFinancialAnalytics(prisma).execute(company?.id ?? null, { ...JULY, ...query }, unitIds, TIME_ZONE);
	const paid = (time: string, data = {}) => ({ confirmedAt: at(time), status: "confirmed", ...data });

	test("compares the revenue of the company with the previous period", async () => {
		const { company, product, sell } = await store();
		await sell({
			buyerFeeTotalCents: 200,
			cashbackCentsRedeemed: 300,
			deliveryFee: 500,
			deliveryMethod: "delivery",
			discountCents: 1000,
			lines: [{ cost: 3000, net: 8700, product, quantity: 10 }],
			payment: paid("07-10T12:00", { coproductionCents: 400, method: "credit_card", sellerFeeCents: 100 }),
		});
		await sell({
			createdAt: at("06-10T12:00"),
			lines: [{ cost: 1000, product, quantity: 5 }],
			payment: paid("06-10T12:00"),
		});
		const { comparison, distribution, summary } = await report(company);
		expect(summary).toMatchObject({
			averageOrderValue: 8700,
			cashbackRedeemedCents: 300,
			coproductionCents: 400,
			deliveryFeeCents: 500,
			discountCents: 1000,
			grossProfitCents: 5700,
			grossRevenueCents: 10_000,
			netRevenueCents: 8200,
			orderCount: 1,
			unknownCostRevenueCents: 0,
		});
		expect(comparison).toEqual({
			averageOrderValuePercent: 74,
			cancelRatePercentPoints: 0,
			grossMarginPercent: (5700 / 8700) * 100 - 80,
			grossProfitPercent: 42.5,
			lostRevenuePercent: null,
			netRevenuePercent: 64,
			orderCountPercent: 0,
			refundedPercent: null,
		});
		expect(distribution).toEqual({
			delivery: [{ method: "delivery", netRevenueCents: 8200, orderCount: 1 }],
			payment: [{ method: "credit_card", netRevenueCents: 8200, orderCount: 1 }],
		});
	});

	test("a partial refund is shared with the platform and the coproducers", async () => {
		const { company, product, sell } = await store();
		await sell({
			buyerFeeTotalCents: 100,
			lines: [
				{ cost: 200, net: 600, product },
				{ cost: null, net: null, product: await create.product(company) },
			],
			payment: paid("07-10T12:00", { coproductionCents: 90, status: "partially_refunded" }),
			refundedCents: 550,
			status: "recebido",
			subtotal: 1000,
			total: 1100,
		});
		expect((await report(company)).summary).toMatchObject({
			coproductionCents: 45,
			grossProfitCents: 600 - 200 - 455,
			netRevenueCents: 455,
			refundedCents: 455,
			unknownCostRevenueCents: 1000,
		});
	});

	test("an order belongs to the day it was paid, then completed, then last changed", async () => {
		const { company, sell } = await store();
		await sell({ createdAt: at("06-30T23:00"), payment: paid("07-01T00:10"), subtotal: 1 });
		await sell({ createdAt: at("07-31T23:00"), payment: paid("08-01T00:10"), subtotal: 10 });
		await sell({
			createdAt: at("06-30T23:00"),
			subtotal: 100,
			timeline: [
				["pronto", at("06-30T23:30")],
				["entregue", at("07-01T00:20")],
				["problema", at("08-02T12:00")],
			],
		});
		await sell({ createdAt: at("06-30T23:00"), subtotal: 1000, updatedAt: at("07-02T12:00") });
		const { distribution, summary, trend } = await report(company);
		expect(summary.netRevenueCents).toBe(1101);
		expect(distribution.payment.map(row => [row.method, row.orderCount])).toEqual([
			["pix", 1],
			["unreported", 2],
		]);
		expect(trend.filter(row => row.orderCount)).toEqual([
			{ grossProfitCents: 0, label: "1", netRevenueCents: 101, orderCount: 2 },
			{ grossProfitCents: 0, label: "2", netRevenueCents: 1000, orderCount: 1 },
		]);
	});

	test("cancelling a paid order is a cancellation even after its refund; an unpaid one is abandonment", async () => {
		const { company, product, sell } = await store();
		const cancelled = (subtotal: number, stage: string, payment?: Sale["payment"], data = {}) =>
			sell({
				lines: [{ cost: 100, product }],
				payment,
				status: "cancelado",
				subtotal,
				timeline: [
					[stage, at("07-10T12:00")],
					["cancelado", at("07-10T13:00")],
				],
				...data,
			});
		await sell({ subtotal: 5000, updatedAt: at("07-10T12:00") });
		await cancelled(3000, "recebido", paid("07-10T12:00", { status: "refunded" }), { refundedCents: 3000 });
		await cancelled(4000, "recebido", paid("07-10T12:00", { status: "partially_refunded" }), {
			refundedCents: 1000,
		});
		await cancelled(2000, "em_preparo", paid("07-10T12:00"));
		await cancelled(700, "awaiting_payment", { status: "failed" });
		await cancelled(500, "awaiting_payment");
		const { cancellation, comparison, paymentAbandonment } = await report(company);
		expect(cancellation).toEqual({
			averageCanceledTicket: 3000,
			byStage: [
				{ lostRevenueCents: 7000, orderCount: 2, stage: "recebido" },
				{ lostRevenueCents: 2000, orderCount: 1, stage: "em_preparo" },
			],
			canceledOrderCount: 3,
			cancelRatePercent: 75,
			lostRevenueCents: 9000,
			pendingRefundCents: 2000,
			refundedCents: 4000,
			refundedOrderCount: 2,
			wastedCostCents: 300,
		});
		expect(paymentAbandonment).toEqual({
			abandonedOrderCount: 2,
			abandonedValueCents: 1200,
			averageAbandonedTicket: 600,
		});
		expect(comparison.cancelRatePercentPoints).toBeNull();
	});

	test("cancellations count in the period they happened and compare with the previous one", async () => {
		const { company, sell } = await store();
		const cancel = (createdAt: Date, cancelledAt: Date | null, subtotal: number) =>
			sell({
				createdAt,
				payment: { confirmedAt: createdAt, status: "confirmed" },
				status: "cancelado",
				subtotal,
				timeline: cancelledAt ? [["cancelado", cancelledAt]] : [],
				updatedAt: at("07-05T12:00"),
			});
		await cancel(at("06-30T23:00"), at("07-01T01:00"), 100);
		await cancel(at("06-29T12:00"), null, 200);
		await cancel(at("07-31T23:00"), at("08-01T01:00"), 1000);
		await cancel(at("06-10T12:00"), at("06-10T13:00"), 400);
		await sell({ createdAt: at("06-10T12:00"), payment: paid("06-10T12:00") });
		const { cancellation, comparison } = await report(company);
		expect(cancellation).toMatchObject({
			byStage: [{ orderCount: 2, stage: "awaiting_payment" }],
			cancelRatePercent: 100,
			lostRevenueCents: 300,
		});
		expect(comparison).toMatchObject({ cancelRatePercentPoints: 50, lostRevenuePercent: -25 });
	});

	test("an order without value has nothing to refund", async () => {
		const { company, sell } = await store();
		await sell({ payment: paid("07-10T12:00", { coproductionCents: 0 }), subtotal: 0 });
		expect((await report(company)).summary).toMatchObject({
			averageOrderValue: 0,
			coproductionCents: 0,
			grossMarginPercent: null,
			netRevenueCents: 0,
			orderCount: 1,
			refundedCents: 0,
		});
	});

	test("shows only the company and its permitted units; a unit outside them is empty", async () => {
		const { company, second, sell, unit } = await store();
		const other = await store();
		const updatedAt = at("07-10T12:00");
		await sell({ subtotal: 10, updatedAt });
		await sell({ subtotal: 100, unit: second, updatedAt });
		await other.sell({ subtotal: 1000, updatedAt });
		const revenue = async (...args: Parameters<typeof report>) =>
			(await report(...args)).summary.netRevenueCents;
		expect(await revenue(company)).toBe(110);
		expect(await revenue(company, { unitId: unit.id })).toBe(10);
		expect(await revenue(company, { unitId: unit.id }, [unit.id])).toBe(10);
		expect(await revenue(company, {}, [second.id])).toBe(100);
		expect(await revenue(null)).toBeGreaterThanOrEqual(1110);
		const outside = await report(company, { unitId: unit.id }, [second.id]);
		const nothing = await report(await create.company());
		expect(outside).toEqual({ ...nothing, comparison: { ...nothing.comparison } });
		expect(outside.trend).toHaveLength(31);
	});

	test("since the last withdrawal the grain follows its age, unless one is chosen", async () => {
		const { company } = await store();
		const query = { endDate: undefined, period: "sinceLastWithdrawal", startDate: undefined };
		expect((await report(company, query)).groupBy).toBe("dayOfMonth");
		await withdrawal(company, daysAgo(5));
		expect((await report(company, query)).groupBy).toBe("dayOfWeek");
		expect((await report(company, { ...query, groupBy: "month" })).groupBy).toBe("month");
	});

	test("without a period, the yearly trend goes back to the first sale", async () => {
		const { company, sell } = await store();
		const year = currentYear();
		const day = (years: number) => new Date(Date.UTC(year - years, 5, 15, 12));
		await sell({ createdAt: day(2), subtotal: 100, updatedAt: day(2) });
		await sell({ createdAt: day(0), subtotal: 10, updatedAt: day(0) });
		const query = { endDate: undefined, groupBy: "year", startDate: undefined };
		expect((await report(company, query)).trend.map(row => [row.label, row.netRevenueCents])).toEqual([
			[String(year - 2), 100],
			[String(year - 1), 0],
			[String(year), 10],
		]);
	});
});

describe("business metrics", () => {
	const report = (company: Row | null, query = {}, unitIds?: string[]) =>
		new GetBusinessMetrics(prisma).execute(company?.id ?? null, { ...JULY, ...query }, unitIds, TIME_ZONE);

	test("measures the kitchen and the couriers by the orders assigned to them", async () => {
		const { company, customer, second, sell, unit } = await store();
		const cook = await create.staff(company, "kitchen", { name: "Bia" });
		const [courier, idle] = [
			await create.staff(company, "courier", { name: "Caio" }),
			await create.staff(company, "courier", { name: "Ana" }),
		];
		const deliver = async (order: Row, { id: courierId }: Row) =>
			prisma.delivery.create({
				data: { companyId: company.id, courierId, orderId: order.id, unitId: unit.id },
			});
		const address = await create.address(customer);
		const bare = await create.address(customer, { isDefault: false, neighborhood: null });
		const first = await sell({
			addressId: address.id,
			deliveryFee: 500,
			deliveryMethod: "delivery",
			preparedById: cook.id,
			subtotal: 1000,
			timeline: [
				["recebido", at("07-10T12:00")],
				["em_preparo", at("07-10T12:10")],
				["pronto", at("07-10T12:30")],
				["saiu_para_entrega", at("07-10T12:35")],
				["entregue", at("07-10T13:00")],
			],
		});
		await deliver(first, courier);
		const later = await sell({
			addressId: bare.id,
			createdAt: at("07-11T12:00"),
			deliveryMethod: "delivery",
			subtotal: 200,
		});
		await deliver(later, courier);
		await sell({
			createdAt: at("07-11T12:00"),
			preparedById: cook.id,
			status: "retirado",
			subtotal: 300,
			timeline: [
				["em_preparo", at("07-11T12:00")],
				["pronto", at("07-11T12:10")],
				["problema", at("07-11T12:15")],
			],
			unit: second,
		});
		const cancelled = await sell({ deliveryMethod: "delivery", preparedById: cook.id, status: "cancelado" });
		await deliver(cancelled, idle);

		const { cooks, couriers, operations } = await report(company);
		expect(cooks).toMatchObject([
			{
				averageMinutes: 15,
				canceledOrderCount: 1,
				fastestMinutes: 10,
				orderCount: 2,
				orders: [
					{ destination: null, minutes: 10 },
					{ destination: "Boa Vista - Rua Dois, 20", minutes: 20 },
				],
				slowestMinutes: 20,
				totalCents: 1800,
				userName: "Bia",
			},
		]);
		expect(couriers).toMatchObject([
			{
				averageMinutes: 25,
				canceledOrderCount: 0,
				deliveryFeeCents: 500,
				orders: [{ destination: "Rua Dois, 20", minutes: null }, { minutes: 25 }],
				userName: "Caio",
			},
			{
				averageMinutes: null,
				canceledOrderCount: 1,
				fastestMinutes: null,
				orderCount: 0,
				slowestMinutes: null,
			},
		]);
		expect(operations).toMatchObject({
			averageDeliveryMinutes: 25,
			averageFulfillmentMinutes: 60,
			averagePrepMinutes: 15,
			problemRatePercent: 25,
		});
	});

	test("orders the staff by orders, then by name", async () => {
		const { company, sell } = await store();
		for (const [name, orders] of [
			["Caio", 1],
			["Bia", 1],
			["Ana", 1],
			["Duda", 2],
		] as const) {
			const { id: preparedById } = await create.staff(company, "kitchen", { name });
			for (let index = 0; index < orders; index++) await sell({ preparedById });
		}
		expect((await report(company)).cooks.map(({ userName }) => userName)).toEqual([
			"Duda",
			"Ana",
			"Bia",
			"Caio",
		]);
	});

	test("peaks use the local hour and weekday", async () => {
		const { company, sell } = await store();
		await sell({ createdAt: at("07-10T22:30"), subtotal: 100 });
		await sell({ createdAt: at("07-10T22:59"), subtotal: 10 });
		const { peaks } = (await report(company)).operations;
		const busy = <Peak extends { orderCount: number }>(rows: Peak[]) => rows.filter(row => row.orderCount);
		expect(busy(peaks.byHourOfDay)).toEqual([{ key: "22", label: "22", orderCount: 2, revenueCents: 110 }]);
		expect(busy(peaks.byDayOfWeek)).toEqual([{ key: "4", label: "Sexta", orderCount: 2, revenueCents: 110 }]);
	});

	test("a customer is new when their first completed order is in the period", async () => {
		const { company, customer, sell } = await store();
		const newcomer = await create.customer(company);
		await sell({ createdAt: at("06-10T12:00") });
		await sell({ createdAt: at("06-11T12:00"), customer: newcomer, status: "cancelado" });
		await sell({ customer, subtotal: 1000 });
		await sell({ createdAt: at("07-12T12:00"), customer: newcomer, subtotal: 300 });
		await sell({ createdAt: at("07-11T12:00"), customer: newcomer, subtotal: 201 });
		expect((await report(company)).customers).toEqual({
			newCustomers: 1,
			ordersPerCustomer: 1.5,
			repeatRatePercent: 50,
			returningCustomers: 1,
			revenuePerCustomer: 751,
		});
	});

	test("discounts show the five coupons most used and their share of the gross revenue", async () => {
		const { company, sell } = await store();
		const coupons = [];
		for (const code of ["A", "B", "C", "D", "E", "F"])
			coupons.push(
				await prisma.coupon.create({ data: { code, companyId: company.id, type: "fixed", value: 100 } }),
			);
		for (const { id: couponId } of [...coupons, coupons[5]!])
			await sell({ couponId, discountCents: 100, subtotal: 1000 });
		await sell({ couponId: coupons[0]!.id, discountCents: 100, status: "cancelado", subtotal: 1000 });
		await sell({ cashbackCentsRedeemed: 200, loyaltyPointsRedeemed: 50, subtotal: 7050 });
		const { discounts } = await report(company);
		expect(discounts).toMatchObject({
			cashbackRedeemedCents: 200,
			couponOrderCount: 7,
			discountCents: 700,
			discountShareOfGrossPercent: 5,
			loyaltyPointsRedeemed: 50,
		});
		expect(discounts.topCoupons).toHaveLength(5);
		expect(discounts.topCoupons[0]).toEqual({
			code: "F",
			discountCents: 200,
			orderCount: 2,
			revenueCents: 1800,
			type: "fixed",
		});
	});

	test("units are compared by revenue, margin and cancellations", async () => {
		const { company, product, second, sell } = await store();
		const third = await create.unit(company, { name: "Fechada" });
		await sell({ lines: [{ cost: 400, net: null, product }] });
		await sell({ lines: [{ cost: null, product, quantity: 2 }] });
		await sell({ status: "cancelado" });
		await sell({ lines: [{ cost: 200, net: 800, product, quantity: 5 }], unit: second });
		await sell({ status: "cancelado", unit: third });
		const { units } = await report(company);
		expect(units).toMatchObject([
			{ averageOrderValue: 5000, cancelRatePercent: 0, grossMarginPercent: 75, unitName: "Praia" },
			{
				averageOrderValue: 1500,
				canceledOrderCount: 1,
				grossMarginPercent: 60,
				grossProfitCents: 600,
				netRevenueCents: 3000,
				orderCount: 2,
				unitName: "Centro",
			},
			{ averageOrderValue: 0, cancelRatePercent: 100, grossMarginPercent: null, unitName: "Fechada" },
		]);
		expect(units[1]!.cancelRatePercent).toBeCloseTo(100 / 3);
	});

	test("shows only the company, the chosen unit or the permitted units; none sold is all zero", async () => {
		const { company, second, sell, unit } = await store();
		const other = await store();
		await sell();
		await sell({ unit: second });
		await sell({ createdAt: at("08-01T00:00") });
		await other.sell();
		const units = async (...args: Parameters<typeof report>) =>
			(await report(...args)).units.map(({ orderCount, unitId }) => [unitId, orderCount]);
		expect((await units(company)).sort()).toEqual(
			[
				[unit.id, 1],
				[second.id, 1],
			].sort(),
		);
		expect(await units(company, { unitId: unit.id })).toEqual([[unit.id, 1]]);
		expect(await units(company, {}, [second.id])).toEqual([[second.id, 1]]);
		expect(await units(null)).toEqual(
			expect.arrayContaining([
				[unit.id, 1],
				[other.unit.id, 1],
			]),
		);
		expect(await report(await create.company())).toMatchObject({
			cooks: [],
			customers: { newCustomers: 0, ordersPerCustomer: 0, repeatRatePercent: 0, revenuePerCustomer: 0 },
			discounts: { discountShareOfGrossPercent: 0, topCoupons: [] },
			operations: { averagePrepMinutes: null, problemRatePercent: 0 },
			units: [],
		});
	});
});

describe("dashboard analytics", () => {
	const report = (company: Row | null, query = {}, unitIds?: string[]) =>
		new GetDashboardAnalytics(prisma).execute(company?.id ?? null, { ...JULY, ...query }, unitIds, TIME_ZONE);

	test("groups deliveries by radius, or by neighborhood where the unit delivers by neighborhood", async () => {
		const { company, customer, second, sell, unit } = await store();
		const name = `Bairro ${crypto.randomUUID()}`;
		await prisma.deliveryZone.createMany({
			data: [
				{ fee: 500, radiusKm: 5, unitId: unit.id },
				{ fee: 500, radiusKm: 8, unitId: unit.id },
			],
		});
		await prisma.unit.update({
			data: {
				neighborhoodDeliveryEnabled: true,
				neighborhoods: {
					create: { fee: 500, neighborhood: { create: { city: "Recife", name, state: "PE" } } },
				},
			},
			where: { id: second.id },
		});
		const { id: addressId } = await create.address(customer, { neighborhood: name.toUpperCase() });
		const deliver = (deliveryFee: number, subtotal: number, data: Sale = {}) =>
			sell({ deliveryFee, deliveryMethod: "delivery", subtotal, ...data });
		await deliver(500, 1000);
		await deliver(500, 1000);
		await deliver(900, 700);
		await deliver(500, 300, { addressId, unit: second });
		await deliver(500, 100, { unit: second });
		await sell({ subtotal: 9000 });
		expect((await report(company)).deliveryRadiusPerformance).toMatchObject([
			{
				deliveryFee: 500,
				neighborhood: null,
				orderCount: 2,
				radiusKm: 5,
				totalRevenue: 3000,
				unitName: "Centro",
			},
			{ deliveryFee: 900, neighborhood: null, orderCount: 1, radiusKm: null, totalRevenue: 1600 },
			{ neighborhood: name, orderCount: 1, radiusKm: null, totalRevenue: 800, unitName: "Praia" },
			{ neighborhood: null, orderCount: 1, radiusKm: null, totalRevenue: 600, unitName: "Praia" },
		]);
	});

	test("counts sold orders of the company and permitted units in the local period", async () => {
		const { company, second, sell, unit } = await store();
		const other = await store();
		await sell({ createdAt: at("07-31T23:30") });
		await sell({
			createdAt: at("07-05T12:00"),
			payment: { status: "confirmed" },
			status: "recebido",
			unit: second,
		});
		await sell({ status: "cancelado" });
		await sell({ createdAt: at("08-01T00:00") });
		await other.sell();
		const days = async (...args: Parameters<typeof report>) =>
			(await report(...args)).ordersByPeriod.filter(row => row.orderCount).map(row => row.label);
		const query = { groupBy: "dayOfMonth" };
		expect(await days(company, query)).toEqual(["5", "31"]);
		expect(await days(company, { ...query, unitId: unit.id })).toEqual(["31"]);
		expect(await days(company, query, [second.id])).toEqual(["5"]);
		expect(await days(null, query)).toEqual(expect.arrayContaining(["5", "10", "31"]));
	});

	test("without a period, the years go back to the first sale", async () => {
		const { company, sell } = await store();
		const year = currentYear();
		await sell({ createdAt: new Date(Date.UTC(year - 1, 5, 15, 12)) });
		const query = { endDate: undefined, startDate: undefined };
		expect(await report(company, query)).toMatchObject({
			groupBy: "year",
			ordersByPeriod: [
				{ label: String(year - 1), orderCount: 1 },
				{ label: String(year), orderCount: 0 },
			],
		});
	});
});

describe("spreadsheet", () => {
	/** Text of every file inside the .xlsx (a zip), by name. */
	function unzip(file: Buffer) {
		const files: Record<string, string> = {};
		let entry = file.indexOf("PK\x01\x02", 0, "latin1");
		while (entry >= 0) {
			const nameLength = file.readUInt16LE(entry + 28);
			const name = file.toString("utf8", entry + 46, entry + 46 + nameLength);
			const start = file.readUInt32LE(entry + 42);
			const data = start + 30 + file.readUInt16LE(start + 26) + file.readUInt16LE(start + 28);
			const bytes = file.subarray(data, data + file.readUInt32LE(entry + 20));
			files[name] = (file.readUInt16LE(entry + 10) === 8 ? inflateRawSync(bytes) : bytes).toString("utf8");
			entry = file.indexOf("PK\x01\x02", entry + 46 + nameLength, "latin1");
		}
		return files;
	}
	async function exported(company: Row | null, query = {}, unitIds?: string[], timeZone?: string) {
		const reports = [
			new GetRevenueSummary(prisma),
			new GetBestSellers(prisma),
			new GetDashboardAnalytics(prisma),
			new GetFinancialAnalytics(prisma),
			new GetBusinessMetrics(prisma),
		] as const;
		const file = await new ExportReports(prisma, ...reports).execute(
			company?.id ?? null,
			{ ...JULY, ...query },
			unitIds,
			timeZone,
		);
		const files = unzip(file);
		return { sheets: files["xl/workbook.xml"]!, text: Object.values(files).join("\n") };
	}
	/** Sells once at each unit to a buyer named after it. */
	async function named(prefix: string) {
		const created = await store();
		for (const [name, unit] of [
			[`${prefix}Centro`, created.unit],
			[`${prefix}Praia`, created.second],
		] as const) {
			const customer = await create.customer(created.company, { user: { name } });
			await created.sell({
				createdAt: at("07-31T23:30"),
				customer,
				lines: [{ product: created.product }],
				unit,
			});
		}
		return created;
	}
	const buyers = (text: string) => [...new Set(text.match(/(?:Mine|Other)(?:Centro|Praia)/g))].sort();

	test("brings the orders of the company and of the units the caller may see", async () => {
		const mine = await named("Mine");
		await named("Other");
		const { sheets, text } = await exported(mine.company, {}, undefined, TIME_ZONE);
		for (const sheet of ["Financeiro", "Resumo", "Mais vendidos", "Entregadores", "Pedidos cancelados"])
			expect(sheets).toContain(`"${sheet}"`);
		expect(text).toContain("Pizza");
		expect(buyers(text)).toEqual(["MineCentro", "MinePraia"]);
		const seen = async (...args: Parameters<typeof exported>) => buyers((await exported(...args)).text);
		expect(await seen(mine.company, { unitId: mine.unit.id }, undefined, TIME_ZONE)).toEqual(["MineCentro"]);
		expect(await seen(mine.company, {}, [mine.second.id], TIME_ZONE)).toEqual(["MinePraia"]);
		expect(await seen(null, {}, undefined, TIME_ZONE)).toEqual(
			expect.arrayContaining(["MineCentro", "OtherPraia"]),
		);
	});

	test("the time zone chosen in the export wins over the one of the browser", async () => {
		const { company } = await named("Mine");
		expect(buyers((await exported(company, { timezone: "UTC" }, undefined, TIME_ZONE)).text)).toEqual([]);
		expect(buyers((await exported(company, { timezone: TIME_ZONE }, undefined, "UTC")).text)).toHaveLength(2);
		const always = { endDate: undefined, startDate: undefined };
		expect(buyers((await exported(company, always)).text)).toHaveLength(2);
	});
});
