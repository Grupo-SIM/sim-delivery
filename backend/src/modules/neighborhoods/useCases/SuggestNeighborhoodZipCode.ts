import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import { NeighborhoodErrors } from "../errors";
import { normalizeNeighborhoodName } from "../normalizeNeighborhoodName";

interface ViaCepSearchRow {
	bairro?: string;
	cep?: string;
}

/** Best-effort base CEP for a neighborhood name. ViaCEP cannot search by neighborhood, so this
 * searches streets sharing the name in the company's city (taken from its units) and keeps a
 * result only when the street's neighborhood matches. Returns null whenever it is unsure. */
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

		try {
			const url = `https://viacep.com.br/ws/${encodeURIComponent(unit.state)}/${encodeURIComponent(unit.city)}/${encodeURIComponent(key)}/json/`;
			const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
			if (!response.ok) return { zipCode: null };

			const rows = (await response.json()) as ViaCepSearchRow[];
			if (!Array.isArray(rows)) return { zipCode: null };

			const match = rows.find(row => row.bairro && row.cep && normalizeNeighborhoodName(row.bairro) === key);
			const zipCode = match?.cep?.replace(/\D/g, "") ?? "";
			return { zipCode: zipCode.length === 8 ? zipCode : null };
		} catch {
			return { zipCode: null };
		}
	}
}
