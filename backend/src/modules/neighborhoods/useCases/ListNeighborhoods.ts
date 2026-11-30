import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { NeighborhoodListReturn } from "../dtos";
import { NeighborhoodErrors } from "../errors";

export class ListNeighborhoods {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(companyId: string | null): Promise<NeighborhoodListReturn> {
		if (!companyId) {
			throw new DomainError(NeighborhoodErrors.NO_COMPANY);
		}

		return this.prisma.neighborhood.findMany({ orderBy: { name: "asc" }, where: { companyId } });
	}
}
