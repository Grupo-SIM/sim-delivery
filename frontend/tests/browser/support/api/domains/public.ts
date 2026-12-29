import type {
	GetPublicReviews200,
	GetPublicUnits200,
	GetPublicUnitsByUnitSlugMenu200,
	PostPublicCouponsValidate200,
} from "@/lib/api/generated/api";
import { defineDomain, refuse, type Wire } from "../domain";
import units, { type Unit } from "./units";

export type MenuSection = Wire<GetPublicUnitsByUnitSlugMenu200[number]>;
export type PublicUnit = Wire<GetPublicUnits200[number]>;
export type MenuItem = MenuSection["items"][number];

export function makeMenuItem(changes: Partial<MenuItem> = {}): MenuItem {
	return {
		cashbackPercent: null,
		description: "",
		featuredRank: null,
		fromPriceCents: 2000,
		id: "item",
		imageUrl: "",
		optionGroups: [],
		popularity: 0,
		priceCents: 2000,
		productFees: [],
		productId: "product",
		productSlug: "product",
		ratingAverage: null,
		ratingCount: 0,
		regularPriceCents: 2000,
		tags: [],
		title: "Produto",
		...changes,
	};
}

type OptionGroup = MenuItem["optionGroups"][number];
type Option = OptionGroup["options"][number];

export const makeOption = (name: string, changes: Partial<Option> = {}): Option => ({
	description: "",
	id: name,
	imageUrl: null,
	maxPerItem: null,
	name,
	popularity: 0,
	priceDeltaCents: 0,
	...changes,
});

export const makeOptionGroup = (name: string, changes: Partial<OptionGroup> = {}): OptionGroup => ({
	allowRepeatSelection: false,
	id: name,
	maxSelect: 1,
	name,
	options: [],
	priceRule: "sum",
	required: false,
	sortOrder: 0,
	...changes,
});

const publicUnit = (unit: Unit): PublicUnit => ({
	addressLine: unit.addressLine,
	bannerLinks: unit.bannerLinks,
	bannerUrls: unit.bannerUrls,
	city: unit.city,
	deliveryFee: unit.deliveryFee,
	deliveryMethods: unit.deliveryMethods,
	facebookUrl: unit.facebookUrl,
	fees: [],
	hours: [],
	id: unit.id,
	imageUrl: unit.imageUrl,
	instagramUrl: unit.instagramUrl,
	isOpenNow: unit.isOpenNow,
	loyaltyEnabled: unit.loyaltyEnabled,
	metaPixelId: unit.metaPixelId,
	minOrderCents: unit.minOrderCents,
	name: unit.name,
	neighborhood: unit.neighborhood,
	neighborhoodDelivery: null,
	phone: unit.phone,
	prepTimeMaxMinutes: unit.prepTimeMaxMinutes,
	prepTimeMinMinutes: unit.prepTimeMinMinutes,
	promotionalImages: [],
	ratingAverage: null,
	ratingCount: 0,
	slug: unit.slug,
	whatsApp: unit.whatsApp,
	xUrl: unit.xUrl,
});

/** What the store reads without an account. Units come from the `units` domain. */
const storefront = defineDomain(
	"public",
	({ scenario: { company } }) => ({
		/** What each coupon takes off, by code; any other is refused. */
		coupons: {} as Record<string, Wire<PostPublicCouponsValidate200>>,
		freight: {
			deliveryFee: 500,
			distanceKm: 1,
			etaMaxMinutes: 40,
			etaMinMinutes: 30,
			neighborhood: "Centro",
		},
		/** Menu of every unit without one in `menus`. */
		menu: [
			{
				categoryId: "category",
				categoryName: "Destaques",
				items: [makeMenuItem({ title: company.product })],
			},
		] as MenuSection[],
		/** Menus by unit slug. */
		menus: {} as Record<string, MenuSection[]>,
		/** Reviews by unit id. */
		reviews: {} as Record<string, Wire<GetPublicReviews200>>,
		/** Fields only the store has (hours, fees, promotional images), by unit slug. */
		unitChanges: {} as Record<string, Partial<PublicUnit>>,
	}),
	{
		"GET /public/reviews": ({ query }, state) => state.reviews[query.get("unitId")!] ?? [],
		"GET /public/units": (_, state, context) =>
			context
				.state(units)
				.units.filter(unit => unit.active)
				.map(unit => ({ ...publicUnit(unit), ...state.unitChanges[unit.slug] })),
		"GET /public/units/{unitSlug}/menu": ({ params }, state, context) =>
			context.state(units).units.some(unit => unit.slug === params.unitSlug && unit.active)
				? (state.menus[params.unitSlug!] ?? state.menu)
				: refuse(404, "UNIT_NOT_FOUND"),
		"POST /public/coupons/validate": ({ body }, state) =>
			state.coupons[body.code] ?? refuse(404, "COUPON_NOT_FOUND"),
		"POST /public/freight/simulate": (_, state) => state.freight,
	},
);
export default storefront;
