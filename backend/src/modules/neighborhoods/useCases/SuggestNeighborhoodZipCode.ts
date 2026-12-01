import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import { NeighborhoodErrors } from "../errors";
import { normalizeNeighborhoodName } from "../normalizeNeighborhoodName";

interface ViaCepRow {
	bairro?: string;
	cep?: string;
	erro?: boolean | string;
}

interface NominatimRow {
	address?: { postcode?: string };
	category?: string;
	type?: string;
}

const NEIGHBORHOOD_PLACE_TYPES = new Set(["neighbourhood", "quarter", "suburb"]);
const USER_AGENT = "neighborhood-zip-suggestion/1.0";

/** Whether a ViaCEP neighborhood is the one the user typed: equal, or one contains the other as
 * whole words (ViaCEP often prefixes "Conjunto"/"Residencial"). */
function sameNeighborhood(candidate: string, key: string): boolean {
	const normalized = normalizeNeighborhoodName(candidate);
	return normalized === key || ` ${normalized} `.includes(` ${key} `) || ` ${key} `.includes(` ${normalized} `);
}

/** Best-effort base CEP for a neighborhood name, in the company's city (taken from its units).
 * ViaCEP cannot search by neighborhood, so it first asks OpenStreetMap (Nominatim) for the
 * neighborhood's postcode and accepts it only if ViaCEP confirms that CEP belongs to a matching
 * neighborhood; otherwise it looks for a street in ViaCEP's street search whose neighborhood
 * matches. Returns null whenever it is unsure. */
export class SuggestNeighborhoodZipCode {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(companyId: string | null, name: string): Promise<{ zipCode: string | null }> {
		if (!companyId) {
			throw new DomainError(NeighborhoodErrors.NO_COMPANY);
		}

		const key = normalizeNeighborhoodName(name);
		if (key.length < 3) return { zipCode: null };

		const unit = await this.prisma.unit.findFirst({
			orderBy: { createdAt: "asc" },
			select: { city: true, state: true },
			where: { city: { not: null }, companyId, state: { not: null } },
		});
		if (!unit?.city || !unit.state) return { zipCode: null };

		const zipCode =
			(await this.fromNominatim(name.trim(), key, unit.city, unit.state)) ??
			(await this.fromViaCepStreets(key, unit.city, unit.state));
		return { zipCode };
	}

	private async fromNominatim(name: string, key: string, city: string, state: string): Promise<string | null> {
		try {
			const query = encodeURIComponent(`${name}, ${city}, ${state}`);
			const response = await fetch(
				`https://nominatim.openstreetmap.org/search?q=${query}&format=jsonv2&addressdetails=1&limit=3&countrycodes=br`,
				{ headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(5_000) },
			);
			if (!response.ok) return null;

			const rows = (await response.json()) as NominatimRow[];
			if (!Array.isArray(rows)) return null;

			for (const row of rows) {
				const zipCode = row.address?.postcode?.replace(/\D/g, "") ?? "";
				if (row.category !== "place" || !NEIGHBORHOOD_PLACE_TYPES.has(row.type ?? "") || zipCode.length !== 8) {
					continue;
				}
				if (await this.cepBelongsTo(zipCode, key)) return zipCode;
			}
		} catch {
			// Fall through to the street search.
		}

		return null;
	}

	private async cepBelongsTo(zipCode: string, key: string): Promise<boolean> {
		try {
			const response = await fetch(`https://viacep.com.br/ws/${zipCode}/json/`, {
				signal: AbortSignal.timeout(5_000),
			});
			if (!response.ok) return false;

			const row = (await response.json()) as ViaCepRow;
			return !row.erro && !!row.bairro && sameNeighborhood(row.bairro, key);
		} catch {
			return false;
		}
	}

	private async fromViaCepStreets(key: string, city: string, state: string): Promise<string | null> {
		try {
			const url = `https://viacep.com.br/ws/${encodeURIComponent(state)}/${encodeURIComponent(city)}/${encodeURIComponent(key)}/json/`;
			const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
			if (!response.ok) return null;

			const rows = (await response.json()) as ViaCepRow[];
			if (!Array.isArray(rows)) return null;

			const match = rows.find(row => row.bairro && row.cep && sameNeighborhood(row.bairro, key));
			const zipCode = match?.cep?.replace(/\D/g, "") ?? "";
			return zipCode.length === 8 ? zipCode : null;
		} catch {
			return null;
		}
	}
}
