import type { PrismaInstance } from "@/shared/infra/sql";
import type { DiscountListReturn } from "../dtos";
import { discountsOfUnits } from "../unitScope";

export class ListDiscounts {
	constructor(private readonly prisma: PrismaInstance) {}

	/** `unitIds` keeps every-unit discounts (empty `unitIds`) plus those targeting the given units. */
	async execute(companyId: string | null, unitIds?: string[]): Promise<DiscountListReturn> {
		return this.prisma.discount.findMany({
			orderBy: [{ active: "asc" }, { createdAt: "desc" }],
			where: {
				...(companyId ? { companyId } : {}),
				...discountsOfUnits(unitIds),
			},
		});
	}
}
