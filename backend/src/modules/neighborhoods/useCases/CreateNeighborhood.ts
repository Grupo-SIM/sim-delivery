import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import { listCompanyCities } from "../companyCities";
import type { CreateNeighborhoodBody, NeighborhoodReturn } from "../dtos";
import { NeighborhoodErrors } from "../errors";
import { normalizeNeighborhoodName } from "../normalizeNeighborhoodName";
import { assertValidZipCodeRange } from "../zipCodeRange";

export class CreateNeighborhood {
	constructor(private readonly prisma: PrismaInstance) {}

	/** Registers a neighborhood in the global catalog, in the company's city (the requested one
	 * when it has a unit there, otherwise its oldest unit's). Returns the existing entry when the
	 * city already has a neighborhood with that name, so it is never registered twice. */
	async execute(companyId: string | null, data: CreateNeighborhoodBody): Promise<NeighborhoodReturn> {
		if (!companyId) {
			throw new DomainError(NeighborhoodErrors.NO_COMPANY);
		}

		const cities = await listCompanyCities(this.prisma, companyId);
		const place =
			(data.city && data.state
				? cities.find(item => item.city === data.city && item.state === data.state)
				: undefined) ?? cities[0];
		if (!place) {
			throw new DomainError(NeighborhoodErrors.NO_COMPANY_CITY);
		}

		const existing = await this.prisma.neighborhood.findMany({ where: place });
		const key = normalizeNeighborhoodName(data.name);
		const match = existing.find(row => normalizeNeighborhoodName(row.name) === key);
		if (match) return match;

		assertValidZipCodeRange(data);

		return this.prisma.neighborhood.create({
			data: { name: data.name, zipCodeEnd: data.zipCodeEnd ?? null, zipCodeStart: data.zipCodeStart ?? null, ...place },
		});
	}
}
