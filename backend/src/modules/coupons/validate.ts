import { CategoryErrors } from "@/modules/categories/errors";
import { ProductErrors } from "@/modules/products/errors";
import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";

/** Category and product targets of a coupon must belong to its company. */
export async function assertCouponScopeTargets(
	prisma: PrismaInstance,
	companyId: string,
	categoryIds?: string[],
	productIds?: string[],
): Promise<void> {
	if (categoryIds?.length) {
		const count = await prisma.category.count({ where: { companyId, id: { in: categoryIds } } });
		if (count !== categoryIds.length) throw new DomainError(CategoryErrors.CATEGORY_NOT_FOUND);
	}
	if (productIds?.length) {
		const count = await prisma.product.count({ where: { companyId, id: { in: productIds } } });
		if (count !== productIds.length) throw new DomainError(ProductErrors.PRODUCT_NOT_FOUND);
	}
}
