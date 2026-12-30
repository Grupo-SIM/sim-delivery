import { assertCompanyUnits } from "@/modules/units/assertCompanyUnits";
import { UserErrors } from "@/modules/users/errors";
import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { DiscountReturn, UpdateDiscountBody } from "../dtos";
import { DiscountErrors } from "../errors";
import { discountsOfUnits } from "../unitScope";
import { assertValidDiscount } from "../validate";

export class UpdateDiscount {
	constructor(private readonly prisma: PrismaInstance) {}

	/**
	 * `unitIds` leaves only the discounts reaching those units, and those of every unit, within reach. Units the
	 * discount already had are accepted back, because the screen submits the whole list.
	 */
	async execute(
		companyId: string | null,
		discountId: string,
		data: UpdateDiscountBody,
		unitIds?: string[],
	): Promise<DiscountReturn> {
		const discount = await this.prisma.discount.findFirst({
			where: { ...(companyId ? { companyId } : {}), id: discountId, ...discountsOfUnits(unitIds) },
		});
		if (!discount) {
			throw new DomainError(DiscountErrors.DISCOUNT_NOT_FOUND);
		}

		const added = (data.unitIds ?? []).filter(unitId => !discount.unitIds.includes(unitId));
		if (unitIds) {
			const reachesOnlyAllowed =
				discount.unitIds.length > 0 && discount.unitIds.every(unitId => unitIds.includes(unitId));
			if (!reachesOnlyAllowed) throw new DomainError(DiscountErrors.DISCOUNT_NOT_FOUND);
			const nextUnitIds = data.unitIds ?? discount.unitIds;
			if (nextUnitIds.length === 0 || nextUnitIds.some(unitId => !unitIds.includes(unitId)))
				throw new DomainError(UserErrors.FORBIDDEN);
		}
		await assertCompanyUnits(this.prisma, discount.companyId, added);

		const startsAt =
			data.startsAt === undefined ? discount.startsAt : data.startsAt ? new Date(data.startsAt) : null;
		const endsAt = data.endsAt === undefined ? discount.endsAt : data.endsAt ? new Date(data.endsAt) : null;
		assertValidDiscount({
			endsAt,
			startsAt,
			type: data.type ?? discount.type,
			value: data.value ?? discount.value,
		});

		return this.prisma.discount.update({
			data: { ...data, endsAt, startsAt },
			where: { id: discountId },
		});
	}
}
