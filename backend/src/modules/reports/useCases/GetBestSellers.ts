import type { PrismaInstance } from "@/shared/infra/sql";
import type { BestSellersReturn, GetReportsQuery } from "../dtos";
import { COUNTED_ORDERS_WHERE } from "../utils/orderStatus";
import { resolveReportDateRange } from "../utils/resolveReportRange";

export class GetBestSellers {
	constructor(private readonly prisma: PrismaInstance) {}

	/** `limit` defaults to the dashboard's top 10; pass `null` to rank every product (spreadsheet export). */
	async execute(
		companyId: string | null,
		query: GetReportsQuery,
		limit: number | null = 10,
		permittedUnitIds?: string[],
		timeZone?: string,
	): Promise<BestSellersReturn> {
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
		const unitFilter = unitId ? { unitId } : permittedUnitIds ? { unitId: { in: permittedUnitIds } } : {};

		const where = {
			order: {
				...(companyId ? { companyId } : {}),
				...COUNTED_ORDERS_WHERE,
				...unitFilter,
				...(since || until
					? { createdAt: { ...(since ? { gte: since } : {}), ...(until ? { lt: until } : {}) } }
					: {}),
			},
		};
		// Profit is only known for items sold with a cost: the others would count as pure profit.
		const [rows, knownRows] = await Promise.all([
			this.prisma.orderItem.groupBy({
				_sum: { quantity: true, total: true },
				by: ["productId", "productName"],
				orderBy: { _sum: { quantity: "desc" } },
				...(limit === null ? {} : { take: limit }),
				where,
			}),
			this.prisma.orderItem.groupBy({
				_sum: { costCents: true, netRevenueCents: true, total: true },
				by: ["productId", "productName"],
				where: { ...where, costCents: { not: null } },
			}),
		]);
		const key = (row: { productId: string; productName: string }) =>
			JSON.stringify([row.productId, row.productName]);
		const knownByKey = new Map(knownRows.map(row => [key(row), row._sum]));

		return rows.map(r => {
			const known = knownByKey.get(key(r));
			const knownCostCents = known?.costCents ?? 0;
			const knownNetRevenueCents = known?.netRevenueCents ?? 0;
			const grossProfitCents = knownNetRevenueCents - knownCostCents;
			return {
				grossMarginPercent: knownNetRevenueCents > 0 ? (grossProfitCents / knownNetRevenueCents) * 100 : null,
				grossProfitCents,
				knownCostCents,
				knownNetRevenueCents,
				productId: r.productId,
				productName: r.productName,
				totalQuantity: r._sum.quantity ?? 0,
				totalRevenue: r._sum.total ?? 0,
				unknownCostRevenueCents: (r._sum.total ?? 0) - (known?.total ?? 0),
			};
		});
	}
}
