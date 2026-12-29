import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import { UnitErrors } from "./errors";

/** Refuses units that are not of the company. */
export async function assertCompanyUnits(prisma: PrismaInstance, companyId: string, unitIds: string[]) {
	const ids = [...new Set(unitIds)];
	if (ids.length === 0) return;
	const count = await prisma.unit.count({ where: { companyId, id: { in: ids } } });
	if (count !== ids.length) throw new DomainError(UnitErrors.UNIT_NOT_FOUND);
}
