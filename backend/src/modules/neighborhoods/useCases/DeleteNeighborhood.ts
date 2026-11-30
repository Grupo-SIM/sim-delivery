import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import { NeighborhoodErrors } from "../errors";

export class DeleteNeighborhood {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(companyId: string | null, neighborhoodId: string): Promise<void> {
		const neighborhood = await this.prisma.neighborhood.findFirst({
			where: { ...(companyId ? { companyId } : {}), id: neighborhoodId },
		});
		if (!neighborhood) {
			throw new DomainError(NeighborhoodErrors.NEIGHBORHOOD_NOT_FOUND);
		}

		await this.prisma.neighborhood.delete({ where: { id: neighborhoodId } });
	}
}
