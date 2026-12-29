import type {
	GetReportsBestSellers200,
	GetReportsBusiness200,
	GetReportsDashboardAnalytics200,
	GetReportsFinancial200,
	GetReportsProductProfitability200,
	GetReportsSummary200,
} from "@/lib/api/generated/api";
import { type Company, createdAt, unitId } from "../../company";
import { defineDomain, reply, type Wire } from "../domain";

export type ProductProfit = Wire<GetReportsProductProfitability200[number]>;
type StaffPerformance = Wire<GetReportsBusiness200["cooks"][number]>;

export function makeProductProfit(changes: Partial<ProductProfit> = {}): ProductProfit {
	return {
		grossMarginPercent: 60,
		grossProfitCents: 12_000,
		hasRecipe: true,
		ingredients: [
			{
				costCents: 600,
				costSharePercent: 75,
				inventoryItemId: "goiabada",
				name: "Goiabada",
				quantity: 0.2,
				unit: "kg",
				unitCostCents: 3000,
			},
			{
				costCents: 200,
				costSharePercent: 25,
				inventoryItemId: "farinha",
				name: "Farinha",
				quantity: 0.4,
				unit: "kg",
				unitCostCents: 500,
			},
		],
		knownCostCents: 8000,
		knownNetRevenueCents: 20_000,
		priceCents: 2000,
		productId: "product",
		productName: "Bolo de rolo",
		theoreticalCostCents: 800,
		theoreticalMarginPercent: 55,
		theoreticalProfitCents: 1200,
		totalQuantity: 10,
		totalRevenue: 20_000,
		wastedCostCents: 0,
		...changes,
	};
}

const makeStaffPerformance = (changes: Partial<StaffPerformance>): StaffPerformance => ({
	averageMinutes: 20,
	canceledOrderCount: 1,
	deliveryFeeCents: 1500,
	fastestMinutes: 12,
	netRevenueCents: 9000,
	orderCount: 3,
	orders: [
		{
			createdAt,
			deliveryFeeCents: 500,
			destination: "Boa Vista",
			displayNumber: 42,
			minutes: 12,
			orderId: "order",
			totalCents: 2500,
		},
	],
	slowestMinutes: 31,
	totalCents: 9000,
	userId: "courier",
	userName: "Carlos Entrega",
	...changes,
});

function makeFinancial(): Wire<GetReportsFinancial200> {
	return {
		cancellation: {
			averageCanceledTicket: 3000,
			byStage: [{ lostRevenueCents: 3000, orderCount: 1, stage: "em_preparo" }],
			canceledOrderCount: 1,
			cancelRatePercent: 9.1,
			lostRevenueCents: 3000,
			pendingRefundCents: 0,
			refundedCents: 3000,
			refundedOrderCount: 1,
			wastedCostCents: 700,
		},
		comparison: {
			averageOrderValuePercent: -2,
			cancelRatePercentPoints: 1.5,
			grossMarginPercent: null,
			grossProfitPercent: null,
			lostRevenuePercent: null,
			netRevenuePercent: 12.5,
			orderCountPercent: 25,
			refundedPercent: null,
		},
		distribution: {
			delivery: [{ method: "pickup", netRevenueCents: 21_000, orderCount: 7 }],
			payment: [
				{ method: "pix", netRevenueCents: 25_000, orderCount: 8 },
				{ method: "unreported", netRevenueCents: 5000, orderCount: 2 },
			],
		},
		groupBy: "dayOfMonth",
		paymentAbandonment: { abandonedOrderCount: 4, abandonedValueCents: 8000, averageAbandonedTicket: 2000 },
		summary: {
			averageOrderValue: 3000,
			cashbackRedeemedCents: 400,
			coproductionCents: 1100,
			deliveryFeeCents: 3500,
			discountCents: 600,
			grossMarginPercent: 60,
			grossProfitCents: 12_000,
			grossRevenueCents: 34_000,
			knownCostCents: 8000,
			knownItemNetRevenueCents: 20_000,
			netRevenueCents: 30_000,
			orderCount: 10,
			refundedCents: 3000,
			unknownCostRevenueCents: 5000,
		},
		trend: [{ grossProfitCents: 12_000, label: "01/01", netRevenueCents: 30_000, orderCount: 10 }],
	};
}

function makeBusiness(company: Company): Wire<GetReportsBusiness200> {
	return {
		cooks: [makeStaffPerformance({ averageMinutes: 15, userId: "cook", userName: "Clara Cozinha" })],
		couriers: [makeStaffPerformance({})],
		customers: {
			newCustomers: 6,
			ordersPerCustomer: 1.7,
			repeatRatePercent: 33.3,
			returningCustomers: 3,
			revenuePerCustomer: 5100,
		},
		discounts: {
			cashbackRedeemedCents: 400,
			couponOrderCount: 2,
			discountCents: 600,
			discountShareOfGrossPercent: 1.8,
			loyaltyPointsRedeemed: 0,
			topCoupons: [
				{ code: "BEMVINDO10", discountCents: 600, orderCount: 2, revenueCents: 5400, type: "percent" },
			],
		},
		operations: {
			averageDeliveryMinutes: 22,
			averageFulfillmentMinutes: 41,
			averagePrepMinutes: 19,
			peaks: {
				byDayOfWeek: [{ key: "5", label: "Sex", orderCount: 6, revenueCents: 18_000 }],
				byHourOfDay: [{ key: "19", label: "19h", orderCount: 4, revenueCents: 12_000 }],
			},
			problemRatePercent: 10,
		},
		units: [
			{
				averageOrderValue: 3000,
				canceledOrderCount: 1,
				cancelRatePercent: 9.1,
				grossMarginPercent: null,
				grossProfitCents: 12_000,
				knownCostCents: 8000,
				netRevenueCents: 30_000,
				orderCount: 10,
				unitId: unitId(company),
				unitName: company.unit,
			},
		],
	};
}

const reports = defineDomain(
	"reports",
	({ scenario: { company } }) => ({
		analytics: {
			deliveryRadiusPerformance: [
				{
					deliveryFee: 500,
					neighborhood: "Boa Vista",
					orderCount: 4,
					radiusKm: null,
					totalRevenue: 11_000,
					unitId: unitId(company),
					unitName: company.unit,
				},
			],
			groupBy: "dayOfMonth",
			ordersByPeriod: [
				{ key: "1", label: "01", orderCount: 3 },
				{ key: "2", label: "02", orderCount: 7 },
			],
		} as Wire<GetReportsDashboardAnalytics200>,
		bestSellers: [
			{
				grossMarginPercent: 60,
				productId: "product",
				productName: "Bolo de rolo",
				totalQuantity: 10,
				totalRevenue: 20_000,
			},
		] as Wire<GetReportsBestSellers200>,
		business: makeBusiness(company),
		financial: makeFinancial(),
		products: [makeProductProfit()],
		summary: {
			averageOrderValue: 3000,
			grossMarginPercent: 60.5,
			orderCount: 10,
			totalRevenue: 30_000,
		} as Wire<GetReportsSummary200>,
	}),
	{
		"GET /reports/best-sellers": (_, state) => state.bestSellers,
		"GET /reports/business": (_, state) => state.business,
		"GET /reports/dashboard-analytics": ({ query }, state) => ({
			...state.analytics,
			groupBy: query.get("groupBy") ?? state.analytics.groupBy,
		}),
		"GET /reports/export": () =>
			reply(200, "workbook", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
		"GET /reports/financial": (_, state) => state.financial,
		"GET /reports/product-profitability": (_, state) => state.products,
		"GET /reports/summary": (_, state) => state.summary,
	},
);
export default reports;
