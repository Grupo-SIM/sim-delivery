import type {
	GetUnits200,
	GetUnitsByUnitIdDeliveryZones200,
	GetUnitsByUnitIdHours200,
	GetUnitsByUnitIdNeighborhoods200,
	GetUnitsByUnitIdWhatsapp200,
} from "@/lib/api/generated/api";
import { type Company, createdAt, unitId } from "../../company";
import { defineDomain, findOr404, newId, refuse, type Wire } from "../domain";
import { connectedWhatsApp, disconnectedWhatsApp, qrCode, waitingForQr } from "./branding";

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

type Zone = Wire<GetUnitsByUnitIdDeliveryZones200[number]>;
type Hours = Wire<GetUnitsByUnitIdHours200[number]>;
type UnitNeighborhood = Wire<GetUnitsByUnitIdNeighborhoods200[number]>;
type WhatsApp = Wire<GetUnitsByUnitIdWhatsapp200>;

/** Only the listing says whether the unit is complete and open. */
const withoutStatus = ({ incomplete: _incomplete, isOpenNow: _isOpenNow, ...unit }: Unit) => unit;

/** Units of the company. The panel lists only the ones assigned to the account; the store lists the active ones. */
const units = defineDomain(
	"units",
	({ scenario: { company, units } }) => ({
		/** Radius bands of each unit, by id. */
		deliveryZones: {} as Record<string, Zone[]>,
		/** Weekly schedule of each unit, by id. */
		hours: {} as Record<string, Hours[]>,
		/** Neighborhoods with their own fee, or not served, of each unit, by id. */
		neighborhoods: {} as Record<string, UnitNeighborhood[]>,
		units: units.map(slug => makeUnit(company, slug)),
		/** Session of each unit, by id; connected unless changed. */
		whatsApp: {} as Record<string, WhatsApp>,
	}),
	{
		"GET /units": (_, { units }, { scenario }) =>
			units.filter(
				unit =>
					scenario.role === "superAdmin" ||
					scenario.role === "owner" ||
					scenario.assignedUnits.includes(unit.slug),
			),
		"GET /units/{unitId}/delivery-zones": ({ params }, state) => state.deliveryZones[params.unitId!] ?? [],
		"GET /units/{unitId}/hours": ({ params }, state) => state.hours[params.unitId!] ?? [],
		"GET /units/{unitId}/neighborhoods": ({ params }, state) => state.neighborhoods[params.unitId!] ?? [],
		"GET /units/{unitId}/whatsapp": ({ params }, state) => {
			const unit = findOr404(state.units, params.unitId!, "UNIT_NOT_FOUND");
			state.whatsApp[unit.id] ??= connectedWhatsApp() as WhatsApp;
			return state.whatsApp[unit.id];
		},
		"GET /units/{unitId}/whatsapp/qr": () => qrCode,
		"PATCH /units/{unitId}": ({ body: { metaCapiToken, ...changes }, params }, state) => {
			const unit = findOr404(state.units, params.unitId!, "UNIT_NOT_FOUND");
			if (metaCapiToken !== undefined) unit.hasMetaCapiToken = Boolean(metaCapiToken?.trim());
			if (changes.isOpenManual !== undefined) unit.isOpenNow = changes.isOpenManual ?? true;
			return withoutStatus(Object.assign(unit, changes));
		},
		"POST /units": ({ body }, state, { scenario }) => {
			const slug = body.name.toLowerCase().replaceAll(" ", "-");
			const unit = makeUnit(scenario.company, slug, { ...body, id: newId("unit") });
			state.units.push(unit);
			return withoutStatus(unit);
		},
		"POST /units/{unitId}/whatsapp/disconnect": ({ params }, state) => {
			state.whatsApp[params.unitId!] = disconnectedWhatsApp() as WhatsApp;
			return state.whatsApp[params.unitId!];
		},
		"POST /units/{unitId}/whatsapp/session": ({ params }, state) => {
			state.whatsApp[params.unitId!] = waitingForQr() as WhatsApp;
			return state.whatsApp[params.unitId!];
		},
		"PUT /units/{unitId}/delivery-zones": ({ body, params }, state) => {
			const zones = body.zones as Pick<Zone, "etaMaxMinutes" | "etaMinMinutes" | "fee" | "radiusKm">[];
			if (new Set(zones.map(zone => zone.radiusKm)).size !== zones.length)
				return refuse(400, "DUPLICATE_ZONE_RADIUS");
			state.deliveryZones[params.unitId!] = zones
				.map(zone => ({
					...zone,
					createdAt,
					id: newId("zone"),
					unitId: params.unitId!,
					updatedAt: createdAt,
				}))
				.sort((a, b) => a.radiusKm - b.radiusKm);
			return state.deliveryZones[params.unitId!];
		},
		"PUT /units/{unitId}/hours": ({ body, params }, state) => {
			state.hours[params.unitId!] = (body.hours as Omit<Hours, "id" | "unitId">[]).map(day => ({
				...day,
				id: `hours-${day.weekday}`,
				unitId: params.unitId!,
			}));
			return state.hours[params.unitId!];
		},
		"PUT /units/{unitId}/neighborhoods": ({ body, params }, state) => {
			state.neighborhoods[params.unitId!] = (body.neighborhoods as UnitNeighborhood[]).map(row => ({
				createdAt,
				etaMaxMinutes: row.etaMaxMinutes ?? null,
				etaMinMinutes: row.etaMinMinutes ?? null,
				excluded: row.excluded ?? false,
				fee: row.fee,
				id: newId("unit-neighborhood"),
				neighborhoodId: row.neighborhoodId,
				unitId: params.unitId!,
				updatedAt: createdAt,
			}));
			return state.neighborhoods[params.unitId!];
		},
	},
);
export default units;
