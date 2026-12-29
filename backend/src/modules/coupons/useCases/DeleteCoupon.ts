import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import { CouponErrors } from "../errors";
import { couponsOfUnits } from "../unitScope";

export class DeleteCoupon {
	constructor(private readonly prisma: PrismaInstance) {}

	/** `unitIds` leaves only the coupons of those units, and the company-wide ones, within reach. */
	async execute(companyId: string | null, couponId: string, unitIds?: string[]): Promise<void> {
		if (!companyId) {
			throw new DomainError(CouponErrors.NO_COMPANY);
		}

		const coupon = await this.prisma.coupon.findFirst({
			where: { companyId, id: couponId, ...couponsOfUnits(unitIds) },
		});
		if (!coupon) {
			throw new DomainError(CouponErrors.COUPON_NOT_FOUND);
		}

		await this.prisma.coupon.delete({ where: { id: couponId } });
	}
}
