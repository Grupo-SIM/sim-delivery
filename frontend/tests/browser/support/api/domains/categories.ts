import type { GetCategories200 } from "@/lib/api/generated/api";
import { createdAt } from "../../company";
import { type Context, type Domain, defineDomain, findOr404, newId, removeById, type Wire } from "../domain";
import products, { visibleProducts } from "./products";

/** What the category itself keeps; its products are joined when it is listed. */
export type CategoryRecord = Omit<Wire<GetCategories200[number]>, "products">;

export function makeCategory(changes: Partial<CategoryRecord> = {}): CategoryRecord {
	return {
		availableFrom: null,
		availableUntil: null,
		companyId: "company",
		createdAt,
		id: "category",
		imageUrl: "",
		name: "Categoria",
		position: 0,
		updatedAt: createdAt,
		...changes,
	};
}

const listed = (category: CategoryRecord, context: Context, unitId?: string | null) => ({
	...category,
	products: visibleProducts(context, unitId)
		.filter(product => product.categoryIds.includes(category.id))
		.map(({ id, title }) => ({ id, title })),
});

/** With a unit, or for staff of some units, only the categories with a product sold there. */
function list(categories: CategoryRecord[], context: Context, unitId?: string | null) {
	const restricted = Boolean(unitId) || !["owner", "superAdmin"].includes(context.scenario.role);
	return categories
		.toSorted((a, b) => Number(a.position) - Number(b.position))
		.map(category => listed(category, context, unitId))
		.filter(category => !restricted || category.products.length > 0);
}

const categories: Domain<{ categories: CategoryRecord[] }> = defineDomain(
	"categories",
	({ scenario: { company } }) => ({
		categories: [
			makeCategory({ companyId: company.slug, id: "doces", name: "Doces" }),
			makeCategory({ companyId: company.slug, id: "bebidas", name: "Bebidas", position: 1 }),
		],
	}),
	{
		"DELETE /categories/{categoryId}": ({ params }, state, context) => {
			findOr404(state.categories, params.categoryId!, "CATEGORY_NOT_FOUND");
			removeById(state.categories, params.categoryId!);
			for (const product of context.state(products).products)
				product.categoryIds = product.categoryIds.filter(id => id !== params.categoryId);
			return { ok: true };
		},
		"GET /categories": ({ query }, state, context) => list(state.categories, context, query.get("unitId")),
		"PATCH /categories/{categoryId}": ({ body, params }, state, context) =>
			listed(
				Object.assign(findOr404(state.categories, params.categoryId!, "CATEGORY_NOT_FOUND"), body),
				context,
			),
		"POST /categories": ({ body }, state, context) => {
			const category = makeCategory({
				...body,
				companyId: context.scenario.company.slug,
				id: newId("category"),
				position: state.categories.length,
			});
			state.categories.push(category);
			return listed(category, context);
		},
		"PUT /categories/order": ({ body }, state, context) => {
			for (const category of state.categories) category.position = body.categoryIds.indexOf(category.id);
			return list(state.categories, context);
		},
	},
);
export default categories;
