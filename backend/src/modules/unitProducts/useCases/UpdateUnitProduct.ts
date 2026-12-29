import { UnitErrors } from "@/modules/units/errors";
import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { UnitProductReturn, UpdateUnitProductBody } from "../dtos";
import { UnitProductErrors } from "../errors";
import {
	mapUnitProductTaxonomy,
	toAdditionalOption,
	unitProductTaxonomyInclude,
	validateExcludedOptions,
	validateUnitProductOptions,
	validateUnitTaxonomy,
} from "./taxonomy";

export class UpdateUnitProduct {
	constructor(private readonly prisma: PrismaInstance) {}
	async execute(
		companyId: string | null,
		unitId: string,
		unitProductId: string,
		data: UpdateUnitProductBody,
	): Promise<UnitProductReturn> {
		const unit = companyId ? await this.prisma.unit.findFirst({ where: { companyId, id: unitId } }) : null;
		if (!companyId || !unit) throw new DomainError(UnitErrors.UNIT_NOT_FOUND);
		const existing = await this.prisma.unitProduct.findFirst({ where: { id: unitProductId, unitId } });
		if (!existing) throw new DomainError(UnitProductErrors.UNIT_PRODUCT_NOT_FOUND);
		const { additionalOptions, categoryIds, excludedOptionIds, optionOverrides, tagIds, window, ...fields } =
			data;
		await validateUnitTaxonomy(this.prisma, companyId, categoryIds, tagIds);
		await validateExcludedOptions(this.prisma, companyId, existing.productId, excludedOptionIds);
		await validateUnitProductOptions(
			this.prisma,
			companyId,
			existing.productId,
			optionOverrides,
			additionalOptions,
		);
		const where = { unitProductId };
		// One batch, so a failure keeps the previous settings. The old rows go in statements of their own because
		// Prisma runs a nested `deleteMany` after the nested `create`, which would erase the new rows too.
		const results = await this.prisma.$transaction([
			...(additionalOptions ? [this.prisma.unitProductAdditionalOption.deleteMany({ where })] : []),
			...(categoryIds !== undefined ? [this.prisma.unitProductCategory.deleteMany({ where })] : []),
			...(excludedOptionIds ? [this.prisma.unitProductExcludedOption.deleteMany({ where })] : []),
			...(optionOverrides ? [this.prisma.unitProductOptionOverride.deleteMany({ where })] : []),
			...(tagIds !== undefined ? [this.prisma.unitProductTag.deleteMany({ where })] : []),
			this.prisma.unitProduct.update({
				data: {
					...fields,
					...(window !== undefined && {
						availableFrom: window?.availableFrom ?? null,
						availableUntil: window?.availableUntil ?? null,
						windowOverridden: window !== null,
					}),
					...(categoryIds !== undefined && { categoriesOverridden: categoryIds !== null }),
					...(tagIds !== undefined && { tagsOverridden: tagIds !== null }),
					additionalOptions: { create: (additionalOptions ?? []).map(toAdditionalOption) },
					categories: { create: (categoryIds ?? []).map(categoryId => ({ categoryId })) },
					excludedOptions: { create: (excludedOptionIds ?? []).map(optionId => ({ optionId })) },
					optionOverrides: { create: optionOverrides ?? [] },
					tags: { create: (tagIds ?? []).map(tagId => ({ tagId })) },
				},
				include: unitProductTaxonomyInclude,
				where: { id: unitProductId },
			}),
		]);
		return mapUnitProductTaxonomy(results.at(-1) as Parameters<typeof mapUnitProductTaxonomy>[0]);
	}
}
