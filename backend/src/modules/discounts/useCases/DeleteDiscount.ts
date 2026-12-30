import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import { DiscountErrors } from "../errors";
import { discountsOfUnits } from "../unitScope";

export class DeleteDiscount {
	constructor(private readonly prisma: PrismaInstance) {}

	/** `unitIds` leaves only the discounts reaching those units, and those of every unit, within reach. */
	async execute(companyId: string | null, discountId: string, unitIds?: string[]): Promise<void> {
		const discount = await this.prisma.discount.findFirst({
			where: { ...(companyId ? { companyId } : {}), id: discountId, ...discountsOfUnits(unitIds) },
		});
		if (
			!discount ||
			(unitIds &&
				(discount.unitIds.length === 0 || discount.unitIds.some(unitId => !unitIds.includes(unitId))))
		) {
			throw new DomainError(DiscountErrors.DISCOUNT_NOT_FOUND);
		}

		await this.prisma.discount.delete({ where: { id: discountId } });
	}
}
