import type { GetUnitsByUnitIdProducts200 } from "@/lib/api/generated/api";
import { createdAt } from "../../company";
import { type Domain, defineDomain, findOr404, newId, refuse, removeById, type Wire } from "../domain";
import products from "./products";
import units from "./units";

export type UnitProduct = Wire<GetUnitsByUnitIdProducts200[number]>;

export function makeUnitProduct(changes: Partial<UnitProduct> = {}): UnitProduct {
	return {
		additionalOptions: [],
		available: true,
		availableFrom: null,
		availableUntil: null,
		cashbackPercentOverride: null,
		categoriesOverridden: false,
		categoryIds: [],
		createdAt,
		excludedOptionIds: [],
		featuredRank: null,
		id: "unit-product",
		optionOverrides: [],
		priceCentsOverride: null,
		productId: "product",
		promotionalPriceCents: null,
		stock: null,
		tagIds: [],
		tagsOverridden: false,
		unitId: "unit",
		updatedAt: createdAt,
		windowOverridden: false,
		...changes,
	};
}

/** The rules of the API: null inherits the product, additional options are updated by id. */
function change(row: UnitProduct, body: Record<string, unknown>) {
	const { additionalOptions, categoryIds, tagIds, window, ...fields } = body as Partial<UnitProduct> & {
		window?: { availableFrom: string | null; availableUntil: string | null } | null;
	};
	Object.assign(row, fields);
	if (categoryIds !== undefined)
		Object.assign(row, { categoriesOverridden: categoryIds !== null, categoryIds: categoryIds ?? [] });
	if (tagIds !== undefined) Object.assign(row, { tagIds: tagIds ?? [], tagsOverridden: tagIds !== null });
	if (window !== undefined)
		Object.assign(row, {
			availableFrom: window?.availableFrom ?? null,
			availableUntil: window?.availableUntil ?? null,
			windowOverridden: window !== null,
		});
	if (additionalOptions)
		row.additionalOptions = additionalOptions.map(option => ({
			available: option.available ?? true,
			description: option.description ?? "",
			groupId: option.groupId,
			id: option.id ?? newId("additional"),
			imageUrl: option.imageUrl ?? null,
			maxPerItem: option.maxPerItem ?? null,
			name: option.name,
			priceDeltaCents: option.priceDeltaCents,
			sortOrder: option.sortOrder ?? 0,
		}));
	return row;
}

/** Menu of each unit: every seeded product is sold in every unit, with the id `<product>-<unit id>`. */
const unitProducts: Domain<{ unitProducts: UnitProduct[] }> = defineDomain(
	"unit-products",
	context => ({
		unitProducts: context
			.state(units)
			.units.flatMap(unit =>
				context
					.state(products)
					.products.map(({ id }) =>
						makeUnitProduct({ id: `${id}-${unit.id}`, productId: id, unitId: unit.id }),
					),
			),
	}),
	{
		"DELETE /units/{unitId}/products/{unitProductId}": ({ params }, state) => {
			findOr404(state.unitProducts, params.unitProductId!, "UNIT_PRODUCT_NOT_FOUND");
			removeById(state.unitProducts, params.unitProductId!);
			return { ok: true };
		},
		"GET /units/{unitId}/products": ({ params }, state) =>
			state.unitProducts.filter(row => row.unitId === params.unitId),
		"PATCH /units/{unitId}/products/{unitProductId}": ({ body, params }, state) =>
			change(findOr404(state.unitProducts, params.unitProductId!, "UNIT_PRODUCT_NOT_FOUND"), body),
		"PATCH /units/{unitId}/products/availability": ({ body, params }, state, context) => {
			const catalog = context.state(products).products;
			const rows = state.unitProducts.filter(row => {
				const categoryIds = row.categoriesOverridden
					? row.categoryIds
					: (catalog.find(product => product.id === row.productId)?.categoryIds ?? []);
				return row.unitId === params.unitId && (!body.categoryId || categoryIds.includes(body.categoryId));
			});
			for (const row of rows) row.available = body.available;
			return { updatedCount: rows.length };
		},
		"POST /units/{unitId}/products": ({ body, params }, state) => {
			const { productId, ...fields } = body;
			if (state.unitProducts.some(row => row.unitId === params.unitId && row.productId === productId))
				return refuse(409, "UNIT_PRODUCT_EXISTS");
			const row = change(
				makeUnitProduct({ id: newId("unit-product"), productId, unitId: params.unitId! }),
				fields,
			);
			state.unitProducts.push(row);
			return row;
		},
	},
);
export default unitProducts;
