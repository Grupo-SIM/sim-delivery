import { normalizeNeighborhoodName } from "@/modules/neighborhoods/normalizeNeighborhoodName";
import type { PrismaInstance } from "@/shared/infra/sql";

export interface NeighborhoodDelivery {
	etaMinutes: number;
	fee: number;
	name: string;
}

export interface UnitNeighborhoodRow {
	etaMinutes: number;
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
 * normalized name first, then by the neighborhood's base CEP. Returns null when the unit does
 * not serve it. */
export async function resolveNeighborhoodDelivery(
	prisma: PrismaInstance,
	unitId: string,
	address: { neighborhood?: string | null; zipCode?: string | null },
): Promise<NeighborhoodDelivery | null> {
	const rows = await prisma.unitNeighborhood.findMany({
		include: { neighborhood: true },
		where: { unitId },
	});
	const match = matchUnitNeighborhood(rows, address);

	return match ? { etaMinutes: match.etaMinutes, fee: match.fee, name: match.neighborhood.name } : null;
}
