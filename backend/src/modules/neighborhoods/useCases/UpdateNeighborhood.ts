import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { NeighborhoodReturn, UpdateNeighborhoodBody } from "../dtos";
import { NeighborhoodErrors } from "../errors";
import { normalizeNeighborhoodName } from "../normalizeNeighborhoodName";
import { assertValidZipCodeRange } from "../zipCodeRange";
import { findManageableNeighborhood } from "./findManageableNeighborhood";

export class UpdateNeighborhood {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(
		companyId: string | null,
		neighborhoodId: string,
		data: UpdateNeighborhoodBody,
	): Promise<NeighborhoodReturn> {
		const neighborhood = await findManageableNeighborhood(this.prisma, companyId, neighborhoodId);

		if (data.name) {
			const siblings = await this.prisma.neighborhood.findMany({
				where: { city: neighborhood.city, id: { not: neighborhoodId }, state: neighborhood.state },
			});
			const key = normalizeNeighborhoodName(data.name);
			if (siblings.some(row => normalizeNeighborhoodName(row.name) === key)) {
				throw new DomainError(NeighborhoodErrors.NEIGHBORHOOD_NAME_TAKEN);
			}
		}

		if (data.zipCodeStart !== undefined || data.zipCodeEnd !== undefined) {
			assertValidZipCodeRange({
				zipCodeEnd: data.zipCodeEnd === undefined ? neighborhood.zipCodeEnd : data.zipCodeEnd,
				zipCodeStart: data.zipCodeStart === undefined ? neighborhood.zipCodeStart : data.zipCodeStart,
			});
		}

		return this.prisma.neighborhood.update({ data, where: { id: neighborhoodId } });
	}
}
