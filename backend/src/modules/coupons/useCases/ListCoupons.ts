import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { CouponListReturn } from "../dtos";
import { CouponErrors } from "../errors";

export class ListCoupons {
	constructor(private readonly prisma: PrismaInstance) {}

	/** `unitIds` keeps company-wide coupons plus those of the given units. */
	async execute(companyId: string | null, unitIds?: string[]): Promise<CouponListReturn> {
		if (!companyId) {
			throw new DomainError(CouponErrors.NO_COMPANY);
		}

		return this.prisma.coupon.findMany({
			orderBy: [{ active: "desc" }, { createdAt: "desc" }],
			where: {
				companyId,
				...(unitIds ? { OR: [{ unitId: null }, { unitId: { in: unitIds } }] } : {}),
			},
		});
	}
}
