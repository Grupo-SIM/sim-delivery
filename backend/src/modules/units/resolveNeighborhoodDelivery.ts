import { normalizeNeighborhoodName } from "@/modules/neighborhoods/normalizeNeighborhoodName";
import type { PrismaInstance } from "@/shared/infra/sql";

export interface NeighborhoodDelivery {
	/** Null when no delivery time is configured (always in exclusion mode). */
	etaMaxMinutes: number | null;
	etaMinMinutes: number | null;
	fee: number;
	name: string | null;
}

export interface NeighborhoodDeliveryUnit {
	deliveryFee: number;
	id: string;
	neighborhoodDeliveryExclusive: boolean;
}

/** Result of resolving a neighborhood delivery: `served` carries the fee/time; `excluded` means the unit
 * explicitly refuses the address (never falls back to the flat fee); `unmatched` means inclusion mode
 * found no served neighborhood. */
export type NeighborhoodDeliveryResolution =
	| { delivery: NeighborhoodDelivery; status: "served" }
	| { status: "excluded" | "unmatched" };

export interface UnitNeighborhoodRow {
	etaMaxMinutes: number | null;
	etaMinMinutes: number | null;
	fee: number;
	neighborhood: { name: string; zipCode: string };
}

/** Picks the unit neighborhood serving an address: normalized name first, then base CEP. */
export function matchUnitNeighborhood<Row extends UnitNeighborhoodRow>(
	rows: Row[],
	address: { neighborhood?: string | null; zipCode?: string | null },
): Row | undefined {
	const key = address.neighborhood ? normalizeNeighborhoodName(address.neighborhood) : "";
	const zipCode = address.zipCode?.replace(/\D/g, "") ?? "";

	return (
		(key && rows.find(row => normalizeNeighborhoodName(row.neighborhood.name) === key)) ||
		(zipCode.length === 8 ? rows.find(row => row.neighborhood.zipCode === zipCode) : undefined)
	);
}

/** Finds the fee/time a unit charges for a customer's address: matches the neighborhood by
 * normalized name first, then by the neighborhood's base CEP.
 * - Inclusion mode (default): the matched row is served with its own fee/time; no match is `unmatched`.
 * - Exclusion mode: rows are the excluded neighborhoods; a match is `excluded`, anything else is served
 *   at the unit's flat fee. */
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

	if (unit.neighborhoodDeliveryExclusive) {
		return match
			? { status: "excluded" }
			: { delivery: { etaMaxMinutes: null, etaMinMinutes: null, fee: unit.deliveryFee, name: null }, status: "served" };
	}

	return match
		? {
				delivery: {
					etaMaxMinutes: match.etaMaxMinutes,
					etaMinMinutes: match.etaMinMinutes,
					fee: match.fee,
					name: match.neighborhood.name,
				},
				status: "served",
			}
		: { status: "unmatched" };
}
