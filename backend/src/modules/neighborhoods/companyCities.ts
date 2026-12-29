import type { PrismaInstance } from "@/shared/infra/sql";

export interface CityRef {
	city: string;
	state: string;
}

/** Distinct cities where the company has units, the one of its oldest unit first. The global neighborhood catalog is scoped by them. */
export async function listCompanyCities(prisma: PrismaInstance, companyId: string): Promise<CityRef[]> {
	const units = await prisma.unit.findMany({
		distinct: ["city", "state"],
		orderBy: { createdAt: "asc" },
		select: { city: true, state: true },
		where: { city: { not: null }, companyId, state: { not: null } },
	});

	return units.flatMap(unit => (unit.city && unit.state ? [{ city: unit.city, state: unit.state }] : []));
}
