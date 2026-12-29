import type { GetUnits200, GetUnitsByUnitIdWhatsapp200 } from "@/lib/api/generated/api";
import { type Company, createdAt, unitId } from "../../company";
import { defineDomain, findOr404, type Wire } from "../domain";
import { connectedWhatsApp } from "./branding";

export type Unit = Wire<GetUnits200[number]>;

const unitName = (company: Company, slug: string) =>
	slug === "centro" ? company.unit : `${company.name} ${slug.charAt(0).toUpperCase()}${slug.slice(1)}`;

/** A unit ready to sell: open, complete and delivering for a flat fee. */
export function makeUnit(company: Company, slug = "centro", changes: Partial<Unit> = {}): Unit {
	return {
		active: true,
		addressLine: "Rua Um",
		bannerLinks: [],
		bannerUrls: [],
		cashbackPercent: 0,
		city: "Recife",
		cnpj: null,
		companyId: company.slug,
		complement: null,
		createdAt,
		deliveryEtaMaxMinutes: 40,
		deliveryEtaMinMinutes: 30,
		deliveryFee: 500,
		deliveryFeeFallbackEnabled: true,
		deliveryMethods: ["delivery", "pickup"],
		facebookUrl: null,
		hasMetaCapiToken: false,
		id: unitId(company, slug),
		imageUrl: null,
		incomplete: false,
		instagramUrl: null,
		isOpenManual: null,
		isOpenNow: true,
		latitude: -8.05,
		longitude: -34.9,
		loyaltyEnabled: false,
		loyaltyPointsRate: 0,
		metaPixelId: null,
		minOrderCents: 0,
		name: unitName(company, slug),
		neighborhood: "Centro",
		neighborhoodDeliveryEnabled: false,
		number: "10",
		phone: null,
		prepTimeMaxMinutes: 30,
		prepTimeMinMinutes: 20,
		reference: null,
		slug,
		state: "PE",
		timeZone: "America/Recife",
		updatedAt: createdAt,
		whatsApp: null,
		xUrl: null,
		zipCode: "50000000",
		...changes,
	};
}

/** Units of the company. The panel lists only the ones assigned to the account; the store lists the active ones. */
const units = defineDomain(
	"units",
	({ scenario: { company, units } }) => ({
		units: units.map(slug => makeUnit(company, slug)),
		/** Session of each unit, by id; connected unless changed. */
		whatsApp: {} as Record<string, Wire<GetUnitsByUnitIdWhatsapp200>>,
	}),
	{
		"GET /units": (_, { units }, { scenario }) =>
			units.filter(
				unit =>
					scenario.role === "superAdmin" ||
					scenario.role === "owner" ||
					scenario.assignedUnits.includes(unit.slug),
			),
		"GET /units/{unitId}/whatsapp": ({ params }, state) => {
			const unit = findOr404(state.units, params.unitId!, "UNIT_NOT_FOUND");
			state.whatsApp[unit.id] ??= connectedWhatsApp();
			return state.whatsApp[unit.id];
		},
	},
);
export default units;
