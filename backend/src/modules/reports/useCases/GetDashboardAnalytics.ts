import { matchUnitNeighborhood } from "@/modules/units/resolveNeighborhoodDelivery";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { DashboardAnalyticsReturn, GetDashboardAnalyticsQuery } from "../dtos";
import { merchantAmount } from "../utils/merchantAmount";
import { COUNTED_ORDERS_WHERE } from "../utils/orderStatus";
import { getOrdersByPeriod } from "../utils/ordersByPeriod";
import { getDefaultReportGroupBy } from "../utils/reportPeriod";
import { resolveReportDateRange } from "../utils/resolveReportRange";

export class GetDashboardAnalytics {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(
		companyId: string | null,
		query: GetDashboardAnalyticsQuery,
		permittedUnitIds?: string[],
		timeZone?: string,
	): Promise<DashboardAnalyticsReturn> {
		const { groupBy: requestedGroupBy, unitId } = query;
		const now = new Date();
		const { since, until } = await resolveReportDateRange(
			this.prisma,
			companyId,
			query,
			now,
			timeZone,
			permittedUnitIds,
		);
		const groupBy = requestedGroupBy ?? getDefaultReportGroupBy(since, now, timeZone);
		const unitFilter = unitId ? { unitId } : permittedUnitIds ? { unitId: { in: permittedUnitIds } } : {};
		const orders = await this.prisma.order.findMany({
			select: {
				address: { select: { neighborhood: true, zipCode: true } },
				buyerFeeTotalCents: true,
				createdAt: true,
				deliveryFee: true,
				deliveryMethod: true,
				payment: { select: { coproductionCents: true, netAmountCents: true, sellerFeeCents: true } },
				total: true,
				unitId: true,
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

		const ordersByPeriod = getOrdersByPeriod(orders, groupBy, since, now, until, timeZone);

		const deliveryOrders = orders.filter(order => order.deliveryMethod === "delivery");
		const unitIds = [...new Set(deliveryOrders.map(order => order.unitId))];
		const units = await this.prisma.unit.findMany({
			select: {
				deliveryZones: { orderBy: { radiusKm: "asc" }, select: { fee: true, radiusKm: true } },
				id: true,
				name: true,
				neighborhoodDeliveryEnabled: true,
				neighborhoods: {
					select: {
						etaMaxMinutes: true,
						etaMinMinutes: true,
						excluded: true,
						fee: true,
						neighborhood: { select: { name: true, zipCodeEnd: true, zipCodeStart: true } },
					},
				},
			},
			where: { id: { in: unitIds } },
		});
		const unitsById = new Map(units.map(unit => [unit.id, unit]));
		const deliveryRadiusPerformance = new Map<
			string,
			{
				deliveryFee: number;
				neighborhood: string | null;
				orderCount: number;
				radiusKm: number | null;
				totalRevenue: number;
				unitId: string;
				unitName: string;
			}
		>();

		for (const order of deliveryOrders) {
			const unit = unitsById.get(order.unitId);
			if (!unit) continue;
			const neighborhood = unit.neighborhoodDeliveryEnabled
				? (matchUnitNeighborhood(unit.neighborhoods, order.address ?? {})?.neighborhood.name ?? null)
				: null;
			const radiusKm = unit.neighborhoodDeliveryEnabled
				? null
				: (unit.deliveryZones.find(zone => zone.fee === order.deliveryFee)?.radiusKm ?? null);
			const key = `${order.unitId}:${neighborhood ?? radiusKm ?? "default"}:${order.deliveryFee}`;
			const row = deliveryRadiusPerformance.get(key) ?? {
				deliveryFee: order.deliveryFee,
				neighborhood,
				orderCount: 0,
				radiusKm,
				totalRevenue: 0,
				unitId: unit.id,
				unitName: unit.name,
			};

			row.orderCount += 1;
			row.totalRevenue += merchantAmount(order);
			deliveryRadiusPerformance.set(key, row);
		}

		return {
			deliveryRadiusPerformance: [...deliveryRadiusPerformance.values()].sort(
				(a, b) => b.totalRevenue - a.totalRevenue,
			),
			groupBy,
			ordersByPeriod,
		};
	}
}
