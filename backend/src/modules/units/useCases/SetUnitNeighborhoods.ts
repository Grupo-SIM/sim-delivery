import { NeighborhoodErrors } from "@/modules/neighborhoods/errors";
import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { SetUnitNeighborhoodsBody, UnitNeighborhoodListReturn } from "../dtos";
import { UnitErrors } from "../errors";

export class SetUnitNeighborhoods {
	constructor(private readonly prisma: PrismaInstance) {}

	/** Replaces the unit's whole set of neighborhood fees. Neighborhoods must be in the unit's city or already linked to it. */
	async execute(
		companyId: string | null,
		unitId: string,
		neighborhoods: SetUnitNeighborhoodsBody["neighborhoods"],
	): Promise<UnitNeighborhoodListReturn> {
		const unit = companyId ? await this.prisma.unit.findFirst({ where: { companyId, id: unitId } }) : null;
		if (!unit || !companyId) {
			throw new DomainError(UnitErrors.UNIT_NOT_FOUND);
		}

		const ids = [...new Set(neighborhoods.map(item => item.neighborhoodId))];
		const owned = await this.prisma.neighborhood.count({
			where: {
				id: { in: ids },
				OR: [{ city: unit.city ?? "", state: unit.state ?? "" }, { unitNeighborhoods: { some: { unitId } } }],
			},
		});
		if (owned !== ids.length) {
			throw new DomainError(NeighborhoodErrors.NEIGHBORHOOD_NOT_FOUND);
		}

		await this.prisma.$transaction([
			this.prisma.unitNeighborhood.deleteMany({ where: { unitId } }),
			this.prisma.unitNeighborhood.createMany({
				data: ids.map(neighborhoodId => {
					const item = neighborhoods.findLast(row => row.neighborhoodId === neighborhoodId)!;
					const excluded = item.excluded ?? false;
					return {
						etaMaxMinutes: excluded ? null : (item.etaMaxMinutes ?? null),
						etaMinMinutes: excluded ? null : (item.etaMinMinutes ?? null),
						excluded,
						fee: excluded ? 0 : item.fee,
						neighborhoodId,
						unitId,
					};
				}),
			}),
		]);

		return this.prisma.unitNeighborhood.findMany({ where: { unitId } });
	}
}
