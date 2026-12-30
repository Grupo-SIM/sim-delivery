import type { PrismaInstance } from "@/shared/infra/sql";
import type { GetReportsQuery, RevenueSummaryReturn } from "../dtos";
import { merchantAmount } from "../utils/merchantAmount";
import { COUNTED_ORDERS_WHERE } from "../utils/orderStatus";
import { resolveReportDateRange } from "../utils/resolveReportRange";

export class GetRevenueSummary {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(
		companyId: string | null,
		query: GetReportsQuery,
		permittedUnitIds?: string[],
		timeZone?: string,
	): Promise<RevenueSummaryReturn> {
		const { unitId } = query;
		const now = new Date();
		const { since, until } = await resolveReportDateRange(
			this.prisma,
			companyId,
			query,
			now,
			timeZone,
			permittedUnitIds,
		);
		const unitFilter = query.unitId
			? { unitId: query.unitId }
			: permittedUnitIds
				? { unitId: { in: permittedUnitIds } }
				: {};

		const orders = await this.prisma.order.findMany({
			select: {
				buyerFeeTotalCents: true,
				payment: { select: { coproductionCents: true, netAmountCents: true, sellerFeeCents: true } },
				total: true,
			},
			where: {
				...(companyId ? { companyId } : {}),
				...COUNTED_ORDERS_WHERE,
				...unitFilter,
				...(since || until
					? { createdAt: { ...(since ? { gte: since } : {}), ...(until ? { lt: until } : {}) } }
					: {}),
			},
		});

		const orderCount = orders.length;
		const totalRevenue = orders.reduce((sum, order) => sum + merchantAmount(order), 0);
		const averageOrderValue = orderCount > 0 ? Math.round(totalRevenue / orderCount) : 0;
		const items = await this.prisma.orderItem.findMany({
			select: { costCents: true, netRevenueCents: true, total: true },
			where: {
				order: {
					...(companyId ? { companyId } : {}),
					...COUNTED_ORDERS_WHERE,
					...unitFilter,
					...(since || until
						? { createdAt: { ...(since ? { gte: since } : {}), ...(until ? { lt: until } : {}) } }
						: {}),
				},
			},
		});
		const known = items.filter(item => item.costCents !== null);
		const knownCostCents = known.reduce((sum, item) => sum + item.costCents!, 0);
		const knownNetRevenueCents = known.reduce((sum, item) => sum + (item.netRevenueCents ?? item.total), 0);
		const unknownCostRevenueCents = items
			.filter(item => item.costCents === null)
			.reduce((sum, item) => sum + (item.netRevenueCents ?? item.total), 0);
		const grossProfitCents = knownNetRevenueCents - knownCostCents;
		const grossMarginPercent =
			knownNetRevenueCents > 0 ? (grossProfitCents / knownNetRevenueCents) * 100 : null;

		return {
			averageOrderValue,
			grossMarginPercent,
			grossProfitCents,
			knownCostCents,
			knownNetRevenueCents,
			orderCount,
			totalRevenue,
			unknownCostRevenueCents,
		};
	}
}
