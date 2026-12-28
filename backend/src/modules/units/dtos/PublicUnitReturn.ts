import { t } from "elysia";
import { EffectiveFeeReturn } from "@/modules/platformFees/dtos";
import { PromotionalImageReturn } from "@/modules/promotionalImages/dtos";

const PublicUnitHoursReturn = t.Object({
	closed: t.Boolean(),
	closesAt: t.Nullable(t.String()),
	opensAt: t.Nullable(t.String()),
	weekday: t.Integer({ maximum: 6, minimum: 0 }),
});

/** Customer-facing shape of a unit: only the fields the storefront needs (docs/04, docs/08). */
/** Min/max fee and time across the neighborhoods a unit serves; shown before the customer's address is known. */
const PublicNeighborhoodDeliveryReturn = t.Object({
	maxEtaMinutes: t.Nullable(t.Integer()),
	maxFee: t.Integer(),
	minEtaMinutes: t.Nullable(t.Integer()),
	minFee: t.Integer(),
});

export const PublicUnitReturn = t.Object({
	addressLine: t.Nullable(t.String()),
	bannerLinks: t.Array(t.String()),
	bannerUrls: t.Array(t.String()),
	city: t.Nullable(t.String()),
	deliveryFee: t.Integer(),
	deliveryMethods: t.Array(t.String()),
	facebookUrl: t.Nullable(t.String()),
	fees: t.Array(EffectiveFeeReturn),
	hours: t.Array(PublicUnitHoursReturn),
	id: t.String(),
	imageUrl: t.Nullable(t.String()),
	instagramUrl: t.Nullable(t.String()),
	isOpenNow: t.Boolean(),
	loyaltyEnabled: t.Boolean(),
	metaPixelId: t.Nullable(t.String()),
	minOrderCents: t.Integer(),
	name: t.String(),
	neighborhood: t.Nullable(t.String()),
	neighborhoodDelivery: t.Nullable(PublicNeighborhoodDeliveryReturn),
	phone: t.Nullable(t.String()),
	prepTimeMaxMinutes: t.Nullable(t.Integer()),
	prepTimeMinMinutes: t.Nullable(t.Integer()),
	promotionalImages: t.Array(PromotionalImageReturn),
	ratingAverage: t.Nullable(t.Number()),
	ratingCount: t.Integer(),
	slug: t.String(),
	whatsApp: t.Nullable(t.String()),
	xUrl: t.Nullable(t.String()),
});
export type PublicUnitReturn = typeof PublicUnitReturn.static;

export const PublicUnitListReturn = t.Array(PublicUnitReturn);
export type PublicUnitListReturn = typeof PublicUnitListReturn.static;
