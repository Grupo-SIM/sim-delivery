import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import { listCompanyCities } from "../companyCities";
import type { NeighborhoodListReturn } from "../dtos";
import { NeighborhoodErrors } from "../errors";

export class ListNeighborhoods {
	constructor(private readonly prisma: PrismaInstance) {}

	/** Global catalog entries for the cities where the company has units, plus any neighborhood already
	 * linked to one of its units (so a saved link never disappears when the city names differ). */
	async execute(companyId: string | null): Promise<NeighborhoodListReturn> {
		if (!companyId) {
			throw new DomainError(NeighborhoodErrors.NO_COMPANY);
		}

		const cities = await listCompanyCities(this.prisma, companyId);

		return this.prisma.neighborhood.findMany({
			orderBy: { name: "asc" },
			where: { OR: [...cities, { unitNeighborhoods: { some: { unit: { companyId } } } }] },
		});
	}
}
