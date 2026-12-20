import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import { listCompanyCities } from "../companyCities";
import type { NeighborhoodListReturn } from "../dtos";
import { NeighborhoodErrors } from "../errors";

export class ListNeighborhoods {
	constructor(private readonly prisma: PrismaInstance) {}

	/** Global catalog entries for the cities where the company has units. */
	async execute(companyId: string | null): Promise<NeighborhoodListReturn> {
		if (!companyId) {
			throw new DomainError(NeighborhoodErrors.NO_COMPANY);
		}

		const cities = await listCompanyCities(this.prisma, companyId);
		if (cities.length === 0) return [];

		return this.prisma.neighborhood.findMany({ orderBy: { name: "asc" }, where: { OR: cities } });
	}
}
