import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { NeighborhoodReturn, UpdateNeighborhoodBody } from "../dtos";
import { NeighborhoodErrors } from "../errors";
import { normalizeNeighborhoodName } from "../normalizeNeighborhoodName";

export class UpdateNeighborhood {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(
		companyId: string | null,
		neighborhoodId: string,
		data: UpdateNeighborhoodBody,
	): Promise<NeighborhoodReturn> {
		const neighborhood = await this.prisma.neighborhood.findFirst({
			where: { ...(companyId ? { companyId } : {}), id: neighborhoodId },
		});
		if (!neighborhood) {
			throw new DomainError(NeighborhoodErrors.NEIGHBORHOOD_NOT_FOUND);
		}

		if (data.name) {
			const siblings = await this.prisma.neighborhood.findMany({
				where: { companyId: neighborhood.companyId, id: { not: neighborhoodId } },
			});
			const key = normalizeNeighborhoodName(data.name);
			if (siblings.some(row => normalizeNeighborhoodName(row.name) === key)) {
				throw new DomainError(NeighborhoodErrors.NEIGHBORHOOD_NAME_TAKEN);
			}
		}

		return this.prisma.neighborhood.update({ data, where: { id: neighborhoodId } });
	}
}
