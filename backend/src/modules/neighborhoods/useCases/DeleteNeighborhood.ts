import type { PrismaInstance } from "@/shared/infra/sql";
import { findManageableNeighborhood } from "./findManageableNeighborhood";

export class DeleteNeighborhood {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(companyId: string | null, neighborhoodId: string): Promise<void> {
		await findManageableNeighborhood(this.prisma, companyId, neighborhoodId);

		await this.prisma.neighborhood.delete({ where: { id: neighborhoodId } });
	}
}
