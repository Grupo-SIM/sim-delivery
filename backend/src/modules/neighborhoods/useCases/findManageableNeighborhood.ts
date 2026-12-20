import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import { listCompanyCities } from "../companyCities";
import { NeighborhoodErrors } from "../errors";

/** Loads a catalog neighborhood the company may change: it must be in one of the company's cities
 * and no other company's unit may serve it (the entry is shared, so changing it would alter their
 * deliveries). `companyId` null (super admin) skips both checks. */
export async function findManageableNeighborhood(
	prisma: PrismaInstance,
	companyId: string | null,
	neighborhoodId: string,
) {
	const neighborhood = await prisma.neighborhood.findUnique({ where: { id: neighborhoodId } });
	if (!neighborhood) {
		throw new DomainError(NeighborhoodErrors.NEIGHBORHOOD_NOT_FOUND);
	}
	if (!companyId) return neighborhood;

	const cities = await listCompanyCities(prisma, companyId);
	if (!cities.some(item => item.city === neighborhood.city && item.state === neighborhood.state)) {
		throw new DomainError(NeighborhoodErrors.NEIGHBORHOOD_NOT_FOUND);
	}

	const usedByOthers = await prisma.unitNeighborhood.count({
		where: { neighborhoodId, unit: { companyId: { not: companyId } } },
	});
	if (usedByOthers > 0) {
		throw new DomainError(NeighborhoodErrors.NEIGHBORHOOD_IN_USE_BY_OTHER_COMPANY);
	}

	return neighborhood;
}
