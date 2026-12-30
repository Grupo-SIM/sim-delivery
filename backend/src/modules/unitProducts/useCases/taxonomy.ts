import { CategoryErrors } from "@/modules/categories/errors";
import { TagErrors } from "@/modules/tags/errors";
import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { AdditionalOptionInput, OptionOverrideInput, UnitProductReturn } from "../dtos";
import { UnitProductErrors } from "../errors";

export const unitProductTaxonomyInclude = {
	additionalOptions: true,
	categories: true,
	excludedOptions: true,
	optionOverrides: true,
	tags: true,
} as const;

type UnitProductTaxonomySource = Omit<
	UnitProductReturn,
	"additionalOptions" | "categoryIds" | "excludedOptionIds" | "optionOverrides" | "tagIds"
> & {
	additionalOptions: {
		available: boolean;
		description: string;
		groupId: string;
		id: string;
		imageUrl: string | null;
		maxPerItem: number | null;
		name: string;
		priceDeltaCents: number;
		sortOrder: number;
	}[];
	categories: { categoryId: string }[];
	excludedOptions: { optionId: string }[];
	optionOverrides: {
		available: boolean | null;
		description: string | null;
		imageUrl: string | null;
		maxPerItem: number | null;
		name: string | null;
		optionId: string;
		priceDeltaCents: number | null;
		sortOrder: number | null;
	}[];
	tags: { tagId: string }[];
};

export function mapUnitProductTaxonomy(association: UnitProductTaxonomySource): UnitProductReturn {
	return {
		...association,
		categoryIds: association.categories.map(item => item.categoryId),
		excludedOptionIds: association.excludedOptions.map(item => item.optionId),
		tagIds: association.tags.map(item => item.tagId),
	};
}

/** Row of an option that exists only in this unit, with the defaults of the omitted fields. */
export function toAdditionalOption(option: AdditionalOptionInput) {
	return {
		available: option.available ?? true,
		description: option.description ?? "",
		groupId: option.groupId,
		imageUrl: option.imageUrl ?? null,
		maxPerItem: option.maxPerItem ?? null,
		name: option.name,
		priceDeltaCents: option.priceDeltaCents,
		sortOrder: option.sortOrder ?? 0,
	};
}

export async function validateExcludedOptions(
	prisma: PrismaInstance,
	companyId: string,
	productId: string,
	optionIds: string[] | undefined,
): Promise<void> {
	if (!optionIds?.length) return;
	const count = await prisma.option.count({
		where: { group: { product: { companyId, id: productId } }, id: { in: optionIds } },
	});
	if (count !== optionIds.length) throw new DomainError(UnitProductErrors.INVALID_EXCLUDED_OPTION);
}

export async function validateUnitProductOptions(
	prisma: PrismaInstance,
	companyId: string,
	productId: string,
	optionOverrides: OptionOverrideInput[] | undefined,
	additionalOptions: AdditionalOptionInput[] | undefined,
	existingLocalOptionIds?: Set<string>,
): Promise<void> {
	const optionIds = optionOverrides?.map(option => option.optionId) ?? [];
	const localOptionIds = additionalOptions?.flatMap(option => (option.id ? [option.id] : [])) ?? [];
	const groupIds = [...new Set(additionalOptions?.map(option => option.groupId) ?? [])];
	if (
		new Set(optionIds).size !== optionIds.length ||
		new Set(localOptionIds).size !== localOptionIds.length ||
		localOptionIds.some(id => !existingLocalOptionIds?.has(id))
	) {
		throw new DomainError(UnitProductErrors.INVALID_EXCLUDED_OPTION);
	}
	if (optionIds.length > 0) {
		const count = await prisma.option.count({
			where: { group: { product: { companyId, id: productId } }, id: { in: optionIds } },
		});
		if (count !== optionIds.length) throw new DomainError(UnitProductErrors.INVALID_EXCLUDED_OPTION);
	}
	if (groupIds.length > 0) {
		const count = await prisma.optionGroup.count({
			where: { id: { in: groupIds }, product: { companyId, id: productId } },
		});
		if (count !== groupIds.length) throw new DomainError(UnitProductErrors.INVALID_EXCLUDED_OPTION);
	}
}

export async function validateUnitTaxonomy(
	prisma: PrismaInstance,
	companyId: string,
	categoryIds?: string[] | null,
	tagIds?: string[] | null,
) {
	if (categoryIds) {
		const count = await prisma.category.count({ where: { companyId, id: { in: categoryIds } } });
		if (count !== categoryIds.length) throw new DomainError(CategoryErrors.CATEGORY_NOT_FOUND);
	}
	if (tagIds) {
		const count = await prisma.tag.count({ where: { companyId, id: { in: tagIds } } });
		if (count !== tagIds.length) throw new DomainError(TagErrors.TAG_NOT_FOUND);
	}
}
