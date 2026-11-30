import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { CreateNeighborhoodBody, NeighborhoodReturn } from "../dtos";
import { NeighborhoodErrors } from "../errors";
import { normalizeNeighborhoodName } from "../normalizeNeighborhoodName";

export class CreateNeighborhood {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(companyId: string | null, data: CreateNeighborhoodBody): Promise<NeighborhoodReturn> {
		if (!companyId) {
			throw new DomainError(NeighborhoodErrors.NO_COMPANY);
		}

		const existing = await this.prisma.neighborhood.findMany({ where: { companyId } });
		const key = normalizeNeighborhoodName(data.name);
		if (existing.some(row => normalizeNeighborhoodName(row.name) === key)) {
			throw new DomainError(NeighborhoodErrors.NEIGHBORHOOD_NAME_TAKEN);
		}

		return this.prisma.neighborhood.create({ data: { ...data, companyId } });
	}
}
