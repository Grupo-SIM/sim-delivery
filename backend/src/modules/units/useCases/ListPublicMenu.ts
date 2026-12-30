import { listCompanyDiscounts, resolveDiscountedPrice } from "@/modules/discounts/pricing";
import { listEffectiveFees } from "@/modules/platformFees/effectiveFees";
import { isWithinAvailability } from "@/shared/availabilityWindow";
import type { PrismaInstance } from "@/shared/infra/sql";
import { completeUnitWhere } from "@/shared/resolve-cnpj";
import { resolveCompanySlug } from "@/shared/resolve-company-slug";
import type { PublicMenuReturn, PublicMenuSectionReturn } from "../dtos";

/**
 * Builds a unit's storefront menu: available associations resolved to per-unit price/cashback,
 * grouped into sections by category (ordered by `position`), with the loose group (no category)
 * last. Public/no-auth; returns [] for a missing unit.
 */
export class ListPublicMenu {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(companySlug: string | undefined, unitSlug: string): Promise<PublicMenuReturn> {
		const resolvedSlug = resolveCompanySlug(companySlug);
		if (!resolvedSlug) {
			return [];
		}

		const company = await this.prisma.company.findUnique({ where: { slug: resolvedSlug } });
		const unit = company
			? await this.prisma.unit.findFirst({
					include: { hours: true },
					where: { active: true, companyId: company.id, slug: unitSlug, ...completeUnitWhere(company) },
				})
			: null;
		if (!unit) {
			return [];
		}
		const loyaltyActive = company!.loyaltyEnabled && unit.loyaltyEnabled;
		const productFees = (await listEffectiveFees(this.prisma, company!.id)).filter(
			fee => fee.applicationScope === "product",
		);

		const discounts = await listCompanyDiscounts(this.prisma, company!.id);

		const associations = await this.prisma.unitProduct.findMany({
			include: {
				additionalOptions: true,
				categories: { include: { category: true } },
				optionOverrides: true,
				product: {
					include: {
						categories: { include: { category: true } },
						optionGroups: {
							include: {
								options: { orderBy: { sortOrder: "asc" } },
							},
							orderBy: { sortOrder: "asc" },
						},
						tags: { include: { tag: true } },
					},
				},
				tags: { include: { tag: true } },
			},
			orderBy: { product: { title: "asc" } },
			where: { available: true, unitId: unit.id },
		});
		const exclusions = this.prisma as unknown as {
			unitProductExcludedOption: {
				findMany: (args: {
					where: { unitProductId: { in: string[] } };
				}) => Promise<{ optionId: string; unitProductId: string }[]>;
			};
		};
		const excludedByAssociation = new Map<string, Set<string>>();
		for (const exclusion of await exclusions.unitProductExcludedOption.findMany({
			where: { unitProductId: { in: associations.map(association => association.id) } },
		})) {
			const ids = excludedByAssociation.get(exclusion.unitProductId) ?? new Set<string>();
			ids.add(exclusion.optionId);
			excludedByAssociation.set(exclusion.unitProductId, ids);
		}

		const ratings = await this.prisma.productReview.groupBy({
			_avg: { rating: true },
			_count: { rating: true },
			by: ["productId"],
			where: { productId: { in: associations.map(association => association.product.id) } },
		});
		const ratingByProduct = new Map(ratings.map(r => [r.productId, r]));
		const productIds = associations.map(association => association.product.id);
		const baseRecipes = await this.prisma.productRecipeIngredient.findMany({
			where: { productId: { in: productIds } },
		});
		const balances = await this.prisma.unitInventoryBalance.findMany({ where: { unitId: unit.id } });
		const availableByItem = new Map(
			balances.map(balance => [
				balance.inventoryItemId,
				Number(balance.quantity) - Number(balance.reservedQuantity),
			]),
		);
		const recipeByProduct = new Map<string, typeof baseRecipes>();
		for (const row of baseRecipes)
			recipeByProduct.set(row.productId, [...(recipeByProduct.get(row.productId) ?? []), row]);
		const sharedOptionIds = associations.flatMap(association =>
			association.product.optionGroups.flatMap(group => group.options.map(option => option.id)),
		);
		const localOptionIds = associations.flatMap(association =>
			(association.additionalOptions ?? []).map(option => option.id),
		);
		const [sharedOptionRecipes, localOptionRecipes] = await Promise.all([
			sharedOptionIds.length
				? this.prisma.optionRecipeIngredient.findMany({ where: { optionId: { in: sharedOptionIds } } })
				: [],
			localOptionIds.length
				? this.prisma.localOptionRecipeIngredient.findMany({
						where: { localOptionId: { in: localOptionIds } },
					})
				: [],
		]);
		const optionDeltasById = new Map<string, { inventoryItemId: string; quantityDelta: number }[]>();
		const addDelta = (optionId: string, inventoryItemId: string, quantityDelta: number) => {
			optionDeltasById.set(optionId, [
				...(optionDeltasById.get(optionId) ?? []),
				{ inventoryItemId, quantityDelta: Number(quantityDelta) },
			]);
		};
		for (const row of sharedOptionRecipes)
			addDelta(row.optionId, row.inventoryItemId, Number(row.quantityDelta));
		for (const row of localOptionRecipes)
			addDelta(row.localOptionId, row.inventoryItemId, Number(row.quantityDelta));
		const optionHasIngredients = (baseRecipe: typeof baseRecipes, optionId: string): boolean => {
			if (baseRecipe.length === 0) return true;
			const requirements = new Map(baseRecipe.map(row => [row.inventoryItemId, Number(row.quantity)]));
			for (const delta of optionDeltasById.get(optionId) ?? [])
				requirements.set(
					delta.inventoryItemId,
					(requirements.get(delta.inventoryItemId) ?? 0) + delta.quantityDelta,
				);
			return [...requirements].every(
				([inventoryItemId, quantity]) => Math.max(0, quantity) <= (availableByItem.get(inventoryItemId) ?? 0),
			);
		};

		// Preserve category order (position asc) with the loose group last.
		const sections = new Map<string, PublicMenuSectionReturn>();
		const positionOf = new Map<string, number>();

		const now = new Date();
		const isVisible = (window: Parameters<typeof isWithinAvailability>[0]) =>
			isWithinAvailability(window, unit.hours, now, unit.timeZone);

		for (const association of associations) {
			const { product } = association;
			if (!isVisible(association.windowOverridden ? association : product)) continue;
			const baseRecipe = recipeByProduct.get(product.id) ?? [];
			if (
				baseRecipe.length > 0 &&
				baseRecipe.some(row => (availableByItem.get(row.inventoryItemId) ?? 0) < Number(row.quantity))
			)
				continue;
			if (baseRecipe.length === 0 && association.stock !== null && association.stock <= 0) continue;
			const excludedOptionIds = excludedByAssociation.get(association.id) ?? new Set<string>();
			const overridesByOptionId = new Map(
				(association.optionOverrides ?? []).map(override => [override.optionId, override]),
			);
			const optionGroups = product.optionGroups.map(group => ({
				...group,
				options: [
					...group.options.map(option => {
						const override = overridesByOptionId.get(option.id);
						return {
							...option,
							available: override?.available ?? option.available,
							description: override?.description ?? option.description,
							imageUrl: override?.imageUrl ?? option.imageUrl,
							maxPerItem: override?.maxPerItem ?? option.maxPerItem,
							name: override?.name ?? option.name,
							priceDeltaCents: override?.priceDeltaCents ?? option.priceDeltaCents,
							sortOrder: override?.sortOrder ?? option.sortOrder,
						};
					}),
					...(association.additionalOptions ?? [])
						.filter(option => option.groupId === group.id)
						.map(option => ({ ...option, popularity: 0 })),
				]
					.filter(
						option =>
							option.available !== false &&
							!excludedOptionIds.has(option.id) &&
							optionHasIngredients(baseRecipe, option.id),
					)
					.sort((a, b) => a.sortOrder - b.sortOrder),
			}));
			const isOrderable = optionGroups.every(group => {
				if (!group.required) return true;
				const capacity = group.options.reduce(
					(sum, option) => sum + (group.maxSelect ?? Number.POSITIVE_INFINITY),
					0,
				);
				return capacity >= 1;
			});
			if (!isOrderable) continue;
			const allCategories = association.categoriesOverridden
				? association.categories.map(item => item.category)
				: product.categories.map(item => item.category);
			const categories = allCategories.filter(isVisible);
			// A product whose categories are all outside their window is hidden, not moved to the loose group.
			if (allCategories.length > 0 && categories.length === 0) continue;
			const tags = (
				association.tagsOverridden
					? association.tags.map(item => item.tag)
					: product.tags.map(item => item.tag)
			)
				.filter(isVisible)
				.map(({ color, id, name }) => ({ color, id, name }));
			const tagIds = tags.map(tag => tag.id);
			const effectiveCategories = categories.length > 0 ? categories : [null];
			for (const category of effectiveCategories) {
				const key = category?.id ?? "";

				let section = sections.get(key);
				if (!section) {
					section = { categoryId: category?.id ?? null, categoryName: category?.name ?? null, items: [] };
					sections.set(key, section);
					positionOf.set(key, category?.position ?? Number.POSITIVE_INFINITY);
				}

				const regularPriceCents = association.priceCentsOverride ?? product.basePriceCents;
				const discounted = resolveDiscountedPrice(
					discounts,
					{ categoryIds: categories.map(item => item.id), productId: product.id, tagIds, unitId: unit.id },
					association.promotionalPriceCents ?? regularPriceCents,
				);
				const basePriceCents = discounted.priceCents;
				const rating = ratingByProduct.get(product.id);

				// "A partir de": base + sum of cheapest available option per required group.
				const fromPriceCents =
					basePriceCents +
					optionGroups
						.filter(g => g.required && g.options.length > 0)
						.reduce((sum, g) => {
							const cheapest = Math.min(...g.options.map(o => o.priceDeltaCents));
							return sum + cheapest;
						}, 0);

				section.items.push({
					cashbackPercent: loyaltyActive
						? (association.cashbackPercentOverride ?? product.cashbackPercentOverride)
						: null,
					description: product.description,
					featuredRank: association.featuredRank,
					fromPriceCents,
					id: association.id,
					imageUrl: product.imageUrl,
					optionGroups: optionGroups.map(g => ({
						allowRepeatSelection: g.allowRepeatSelection,
						id: g.id,
						maxSelect: g.maxSelect,
						name: g.name,
						options: g.options.map(o => ({
							description: o.description,
							id: o.id,
							imageUrl: o.imageUrl,
							maxPerItem: o.maxPerItem,
							name: o.name,
							popularity: o.popularity,
							priceDeltaCents: o.priceDeltaCents,
						})),
						priceRule: g.priceRule,
						required: g.required,
						sortOrder: g.sortOrder,
					})),
					popularity: product.popularity,
					priceCents: basePriceCents,
					productFees,
					productId: product.id,
					productSlug: product.slug,
					ratingAverage: rating?._avg.rating ?? null,
					ratingCount: rating?._count.rating ?? 0,
					regularPriceCents: Math.max(regularPriceCents, discounted.regularPriceCents),
					tags,
					title: product.title,
				});
			}
		}

		return [...sections.entries()]
			.sort(([a], [b]) => (positionOf.get(a) ?? 0) - (positionOf.get(b) ?? 0))
			.map(([, section]) => section);
	}
}
