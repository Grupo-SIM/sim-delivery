import { listEffectiveFees } from "@/modules/platformFees/effectiveFees";
import type { PrismaInstance } from "@/shared/infra/sql";
import { completeUnitWhere } from "@/shared/resolve-cnpj";
import { resolveCompanySlug } from "@/shared/resolve-company-slug";
import type { PublicUnitListReturn } from "../dtos";
import { isUnitOpen } from "../isUnitOpen";
import { type DeliveryEta, type UnitDefaultEta, withDefaultEta } from "../resolveNeighborhoodDelivery";

/** Fee/time range a customer sees before giving an address: every served neighborhood plus, when the
 * flat-fee fallback is on, the flat fee (which covers neighborhoods without a row). Null when nothing is served. */
function summarizeNeighborhoodDelivery(
	unit: UnitDefaultEta & { deliveryFee: number; deliveryFeeFallbackEnabled: boolean },
	neighborhoods: Array<DeliveryEta & { excluded: boolean; fee: number }>,
) {
	const bands = neighborhoods
		.filter(row => !row.excluded)
		.map(row => ({ ...withDefaultEta(row, unit), fee: row.fee }));
	if (unit.deliveryFeeFallbackEnabled) {
		bands.push({
			...withDefaultEta({ etaMaxMinutes: null, etaMinMinutes: null }, unit),
			fee: unit.deliveryFee,
		});
	}
	if (bands.length === 0) return null;

	return {
		maxEtaMinutes: maxOrNull(bands.flatMap(row => row.etaMaxMinutes ?? row.etaMinMinutes ?? [])),
		maxFee: Math.max(...bands.map(row => row.fee)),
		minEtaMinutes: minOrNull(bands.flatMap(row => row.etaMinMinutes ?? row.etaMaxMinutes ?? [])),
		minFee: Math.min(...bands.map(row => row.fee)),
	};
}

const minOrNull = (values: number[]) => (values.length ? Math.min(...values) : null);
const maxOrNull = (values: number[]) => (values.length ? Math.max(...values) : null);

/**
 * Lists the storefront units of the company that owns `slug` (the value baked into
 * each whitelabel build). Public/no-auth; returns [] for a missing or unknown variant.
 */
export class ListPublicUnits {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(slug: string | undefined): Promise<PublicUnitListReturn> {
		const resolvedSlug = resolveCompanySlug(slug);
		if (!resolvedSlug) {
			return [];
		}

		const company = await this.prisma.company.findUnique({ where: { slug: resolvedSlug } });
		if (!company) {
			return [];
		}

		const [units, ratings, fees] = await Promise.all([
			this.prisma.unit.findMany({
				include: {
					hours: true,
					neighborhoods: { select: { etaMaxMinutes: true, etaMinMinutes: true, excluded: true, fee: true } },
					promotionalImages: {
						include: { promotionalImage: true },
						orderBy: [{ position: "asc" }, { createdAt: "asc" }],
					},
					whatsAppConnection: { select: { connectedPhone: true } },
				},
				orderBy: { createdAt: "asc" },
				where: { active: true, companyId: company.id, ...completeUnitWhere(company) },
			}),
			this.prisma.review.groupBy({
				_avg: { rating: true },
				_count: { rating: true },
				by: ["orderId"],
				where: { companyId: company.id },
			}),
			listEffectiveFees(this.prisma, company.id),
		]);
		const reviewedOrders = await this.prisma.order.findMany({
			select: { id: true, unitId: true },
			where: { id: { in: ratings.map(rating => rating.orderId) } },
		});
		const unitIdsByOrderId = new Map(reviewedOrders.map(order => [order.id, order.unitId]));
		const ratingsByUnit = new Map<string, { count: number; sum: number }>();
		for (const rating of ratings) {
			const unitId = unitIdsByOrderId.get(rating.orderId);
			if (!unitId || rating._avg.rating === null) continue;

			const entry = ratingsByUnit.get(unitId) ?? { count: 0, sum: 0 };
			entry.count += rating._count.rating;
			entry.sum += rating._avg.rating * rating._count.rating;
			ratingsByUnit.set(unitId, entry);
		}

		return units.map(({ hours, neighborhoods, promotionalImages, whatsAppConnection, ...unit }) => {
			const rating = ratingsByUnit.get(unit.id);
			return {
				addressLine: unit.addressLine,
				bannerLinks: unit.bannerUrls.map((_, index) => unit.bannerLinks[index] ?? ""),
				bannerUrls: unit.bannerUrls,
				city: unit.city,
				deliveryFee: unit.deliveryFee,
				deliveryMethods: unit.deliveryMethods,
				facebookUrl: unit.facebookUrl,
				fees,
				hours: hours.map(({ closed, closesAt, opensAt, weekday }) => ({
					closed,
					closesAt,
					opensAt,
					weekday,
				})),
				id: unit.id,
				imageUrl: unit.imageUrl,
				instagramUrl: unit.instagramUrl,
				isOpenNow: isUnitOpen(hours, unit.isOpenManual, new Date(), unit.timeZone),
				loyaltyEnabled: company.loyaltyEnabled && unit.loyaltyEnabled,
				metaPixelId: unit.metaPixelId ?? null,
				minOrderCents: unit.minOrderCents,
				name: unit.name,
				neighborhood: unit.neighborhood,
				neighborhoodDelivery: unit.neighborhoodDeliveryEnabled
					? summarizeNeighborhoodDelivery(unit, neighborhoods)
					: null,
				phone: unit.phone,
				prepTimeMaxMinutes: unit.prepTimeMaxMinutes,
				prepTimeMinMinutes: unit.prepTimeMinMinutes,
				promotionalImages: promotionalImages.map(row => row.promotionalImage),
				ratingAverage: rating ? rating.sum / rating.count : null,
				ratingCount: rating?.count ?? 0,
				slug: unit.slug,
				whatsApp: unit.whatsApp ?? whatsAppConnection?.connectedPhone ?? null,
				xUrl: unit.xUrl,
			};
		});
	}
}
