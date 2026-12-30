import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { ValidateCouponBody, ValidateCouponReturn } from "../dtos";
import { CouponErrors } from "../errors";

export type ValidateCouponInput = ValidateCouponBody & { customerId?: string };

/** Orders in these statuses no longer spend the coupon's per-customer limit. */
export const COUPON_UNUSED_STATUSES = ["cancelado", "falta_de_pagamento"];

export class ValidateCoupon {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(data: ValidateCouponInput): Promise<ValidateCouponReturn> {
		const { code, customerId, items, orderSubtotal, unitId, slug } = data;

		const company = await this.prisma.company.findUnique({ where: { slug } });
		if (!company) throw new DomainError(CouponErrors.COMPANY_NOT_FOUND);

		const coupon = await this.prisma.coupon.findUnique({
			where: { companyId_code: { code: code.toUpperCase(), companyId: company.id } },
		});
		if (!coupon?.active) throw new DomainError(CouponErrors.COUPON_NOT_FOUND);

		if (coupon.unitId && coupon.unitId !== unitId) throw new DomainError(CouponErrors.COUPON_NOT_FOUND);

		if (coupon.expiresAt && coupon.expiresAt < new Date()) throw new DomainError(CouponErrors.COUPON_EXPIRED);

		if (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) {
			throw new DomainError(CouponErrors.COUPON_EXHAUSTED);
		}

		if (coupon.maxUsesPerCustomer !== null && customerId) {
			const usedByCustomer = await this.prisma.order.count({
				where: {
					companyId: coupon.companyId,
					couponId: coupon.id,
					customerId,
					status: { notIn: COUPON_UNUSED_STATUSES },
				},
			});
			if (usedByCustomer >= coupon.maxUsesPerCustomer) {
				throw new DomainError(CouponErrors.COUPON_EXHAUSTED);
			}
		}

		if (coupon.productIds.length > 0 || coupon.categoryIds.length > 0) {
			if (!items?.length) throw new DomainError(CouponErrors.COUPON_OUT_OF_SCOPE);
			const associations = await this.prisma.unitProduct.findMany({
				select: {
					categories: { select: { categoryId: true } },
					categoriesOverridden: true,
					product: { select: { categories: { select: { categoryId: true } } } },
					productId: true,
				},
				where: { id: { in: items.map(item => item.unitProductId) }, unitId },
			});
			const productMatches = associations.some(association =>
				coupon.productIds.includes(association.productId),
			);
			const categoryIds = new Set(
				associations.flatMap(association =>
					association.categoriesOverridden
						? association.categories.map(row => row.categoryId)
						: (association.product?.categories ?? []).map(row => row.categoryId),
				),
			);
			const categoryMatches = coupon.categoryIds.some(categoryId => categoryIds.has(categoryId));
			if (!productMatches && !categoryMatches) throw new DomainError(CouponErrors.COUPON_OUT_OF_SCOPE);
		}

		if (orderSubtotal < coupon.minOrderCents) throw new DomainError(CouponErrors.ORDER_TOO_SMALL);

		const discountCents = Math.min(
			orderSubtotal,
			coupon.type === "percent" ? Math.round((orderSubtotal * coupon.value) / 100) : coupon.value,
		);

		return {
			couponId: coupon.id,
			discountCents,
			type: coupon.type as "percent" | "fixed",
			value: coupon.value,
		};
	}
}
