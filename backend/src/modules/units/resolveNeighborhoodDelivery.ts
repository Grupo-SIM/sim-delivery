import { normalizeNeighborhoodName } from "@/modules/neighborhoods/normalizeNeighborhoodName";
import { zipCodeInRange } from "@/modules/neighborhoods/zipCodeRange";
import type { PrismaInstance } from "@/shared/infra/sql";

export interface DeliveryEta {
	etaMaxMinutes: number | null;
	etaMinMinutes: number | null;
}

export interface NeighborhoodDelivery extends DeliveryEta {
	fee: number;
	name: string;
}

export interface UnitDefaultEta {
	deliveryEtaMaxMinutes: number | null;
	deliveryEtaMinMinutes: number | null;
}

export interface NeighborhoodDeliveryUnit extends UnitDefaultEta {
	id: string;
}

/** Result of resolving a neighborhood delivery: `served` carries the neighborhood's own fee/time;
 * `excluded` means the unit explicitly refuses the address (never falls back to the flat fee);
 * `unmatched` means the neighborhood has no row, so the caller applies the flat-fee fallback. */
export type NeighborhoodDeliveryResolution =
	| { delivery: NeighborhoodDelivery; status: "served" }
	| { status: "excluded" | "unmatched" };

export interface UnitNeighborhoodRow extends DeliveryEta {
	excluded: boolean;
	fee: number;
	neighborhood: { name: string; zipCodeEnd: string | null; zipCodeStart: string | null };
}

/** Uses the unit's default delivery time when the given one has neither bound. */
export function withDefaultEta(eta: DeliveryEta, unit: UnitDefaultEta): DeliveryEta {
	return eta.etaMinMinutes === null && eta.etaMaxMinutes === null
		? { etaMaxMinutes: unit.deliveryEtaMaxMinutes, etaMinMinutes: unit.deliveryEtaMinMinutes }
		: { etaMaxMinutes: eta.etaMaxMinutes, etaMinMinutes: eta.etaMinMinutes };
}

/** Picks the unit neighborhood row matching an address: normalized name first, then the CEP range
 * containing the address CEP (the narrowest range when several overlap). */
export function matchUnitNeighborhood<Row extends UnitNeighborhoodRow>(
	rows: Row[],
	address: { neighborhood?: string | null; zipCode?: string | null },
): Row | undefined {
	const key = address.neighborhood ? normalizeNeighborhoodName(address.neighborhood) : "";
	const zipCode = address.zipCode?.replace(/\D/g, "") ?? "";

	const byName = key ? rows.find(row => normalizeNeighborhoodName(row.neighborhood.name) === key) : undefined;
	if (byName || zipCode.length !== 8) return byName;

	return rows
		.filter(row => zipCodeInRange(row.neighborhood, zipCode))
		.sort(
			(a, b) =>
				Number(a.neighborhood.zipCodeEnd) -
				Number(a.neighborhood.zipCodeStart) -
				(Number(b.neighborhood.zipCodeEnd) - Number(b.neighborhood.zipCodeStart)),
		)[0];
}

/** Finds the fee/time a unit charges for a customer's address: matches the neighborhood by normalized
 * name first, then by the neighborhood's CEP range. An included row is `served` with its own fee and time
 * (the unit's default time when it has none); an excluded row is `excluded`; no row is `unmatched`. */
export async function resolveNeighborhoodDelivery(
	prisma: PrismaInstance,
	unit: NeighborhoodDeliveryUnit,
	address: { neighborhood?: string | null; zipCode?: string | null },
): Promise<NeighborhoodDeliveryResolution> {
	const rows = await prisma.unitNeighborhood.findMany({
		include: { neighborhood: true },
		where: { unitId: unit.id },
	});
	const match = matchUnitNeighborhood(rows, address);

	if (!match) return { status: "unmatched" };
	if (match.excluded) return { status: "excluded" };

	return {
		delivery: {
			...withDefaultEta(match, unit),
			fee: match.fee,
			name: match.neighborhood.name,
		},
		status: "served",
	};
}
