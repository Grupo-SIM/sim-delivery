import type {
	GetProducts200,
	GetProductsByProductIdOptionGroups200,
	GetProductsByProductIdRecipe200,
} from "@/lib/api/generated/api";
import { createdAt } from "../../company";
import {
	type Context,
	type Domain,
	defineDomain,
	findOr404,
	newId,
	refuse,
	removeById,
	type Wire,
} from "../domain";
import categories from "./categories";
import tags from "./tags";
import unitProducts, { makeUnitProduct } from "./unit-products";
import units from "./units";

type ListedProduct = Wire<GetProducts200[number]>;
export type OptionGroup = Wire<GetProductsByProductIdOptionGroups200[number]>;
export type Option = OptionGroup["options"][number];
export type Recipe = Wire<GetProductsByProductIdRecipe200>;

/** What the product itself keeps; categories, tags, options and units are joined when it is listed. */
export type ProductRecord = Omit<
	ListedProduct,
	"categories" | "optionGroupCount" | "optionGroups" | "tags" | "unitAvailability"
> & { categoryIds: string[]; tagIds: string[] };

export function makeProduct(changes: Partial<ProductRecord> = {}): ProductRecord {
	return {
		availableFrom: null,
		availableUntil: null,
		basePriceCents: 2000,
		cashbackPercentOverride: null,
		categoryIds: [],
		companyId: "company",
		createdAt,
		description: "",
		id: "product",
		imageUrl: "",
		popularity: 0,
		slug: "product",
		tagIds: [],
		title: "Produto",
		updatedAt: createdAt,
		...changes,
	};
}

export function makeOption(changes: Partial<Option> = {}): Option {
	return {
		available: true,
		description: "",
		groupId: "group",
		id: "option",
		imageUrl: null,
		maxPerItem: null,
		name: "Opção",
		popularity: 0,
		priceDeltaCents: 0,
		sortOrder: 0,
		...changes,
	};
}

export function makeOptionGroup(changes: Partial<OptionGroup> = {}): OptionGroup {
	return {
		allowRepeatSelection: false,
		id: "group",
		maxSelect: null,
		name: "Grupo",
		options: [],
		priceRule: "sum",
		productId: "product",
		required: false,
		sortOrder: 0,
		...changes,
	};
}

/** Staff of some units only reaches the products sold there. */
export function visibleUnitIds({ scenario, state }: Context) {
	return state(units)
		.units.filter(
			unit => ["owner", "superAdmin"].includes(scenario.role) || scenario.assignedUnits.includes(unit.slug),
		)
		.map(unit => unit.id);
}

export function visibleProducts(context: Context, unitId?: string | null): ProductRecord[] {
	const allowed = unitId ? [unitId] : visibleUnitIds(context);
	const restricted = Boolean(unitId) || !["owner", "superAdmin"].includes(context.scenario.role);
	const sold = context.state(unitProducts).unitProducts.filter(row => allowed.includes(row.unitId));
	return context
		.state(products)
		.products.filter(product => !restricted || sold.some(row => row.productId === product.id));
}

function listed(product: ProductRecord, context: Context): ListedProduct {
	const { categoryIds, tagIds, ...fields } = product;
	const groups = context.state(products).optionGroups.filter(group => group.productId === product.id);
	const allowed = visibleUnitIds(context);
	return {
		...fields,
		categories: context
			.state(categories)
			.categories.filter(category => categoryIds.includes(category.id))
			.map(({ id, name, position }) => ({ id, name, position })),
		optionGroupCount: groups.length,
		optionGroups: groups.map(({ id, name, options }) => ({ id, name, optionCount: options.length })),
		tags: context
			.state(tags)
			.tags.filter(tag => tagIds.includes(tag.id))
			.map(({ color, id, name }) => ({ color, id, name })),
		unitAvailability: context
			.state(unitProducts)
			.unitProducts.filter(row => row.productId === product.id && allowed.includes(row.unitId))
			.map(({ available, id, unitId }) => ({ available, unitId, unitProductId: id })),
	};
}

interface State {
	optionGroups: OptionGroup[];
	products: ProductRecord[];
	/** By product id; empty when missing. */
	recipes: Record<string, Recipe>;
}

const groupOf = (state: State, params: Record<string, string>) =>
	findOr404(
		state.optionGroups.filter(group => group.productId === params.productId),
		params.groupId!,
		"INVALID_OPTION_GROUP",
	);

/** Seeds one product with options ("bolo", in "Doces") and one without ("cafe", in "Bebidas", vegan). */
const products: Domain<State> = defineDomain<State>(
	"products",
	({ scenario: { company } }) => ({
		optionGroups: [
			makeOptionGroup({
				id: "cobertura",
				name: "Cobertura",
				options: [
					makeOption({ groupId: "cobertura", id: "chocolate", name: "Chocolate", priceDeltaCents: 300 }),
					makeOption({ groupId: "cobertura", id: "goiabada", name: "Goiabada", sortOrder: 1 }),
				],
				productId: "bolo",
			}),
		],
		products: [
			makeProduct({ categoryIds: ["doces"], companyId: company.slug, id: "bolo", title: company.product }),
			makeProduct({
				basePriceCents: 500,
				categoryIds: ["bebidas"],
				companyId: company.slug,
				id: "cafe",
				tagIds: ["vegano"],
				title: "Café coado",
			}),
		],
		recipes: {},
	}),
	{
		"DELETE /products/{productId}": ({ params }, state, context) => {
			findOr404(state.products, params.productId!, "PRODUCT_NOT_FOUND");
			removeById(state.products, params.productId!);
			const sold = context.state(unitProducts);
			sold.unitProducts = sold.unitProducts.filter(row => row.productId !== params.productId);
			return { ok: true };
		},
		"DELETE /products/{productId}/option-groups/{groupId}": ({ params }, state) => {
			removeById(state.optionGroups, groupOf(state, params).id);
			return { ok: true };
		},
		"DELETE /products/{productId}/option-groups/{groupId}/options/{optionId}": ({ params }, state) => {
			const group = groupOf(state, params);
			findOr404(group.options, params.optionId!, "INVALID_OPTION_GROUP");
			removeById(group.options, params.optionId!);
			return { ok: true };
		},
		"GET /products": (_, _state, context) =>
			visibleProducts(context)
				.toSorted((a, b) => a.title.localeCompare(b.title, "pt-BR"))
				.map(product => listed(product, context)),
		"GET /products/{productId}/option-groups": ({ params, query }, state, context) => {
			const row = context
				.state(unitProducts)
				.unitProducts.find(
					each => each.productId === params.productId && each.unitId === query.get("unitId"),
				);
			return state.optionGroups
				.filter(group => group.productId === params.productId)
				.map(group => ({
					...group,
					options: group.options.map(option => ({
						...option,
						available:
							row?.optionOverrides.find(each => each.optionId === option.id)?.available ?? option.available,
					})),
				}));
		},
		"GET /products/{productId}/recipe": ({ params }, state) =>
			state.recipes[params.productId!] ?? { ingredients: [], optionDeltas: [] },
		"GET /products/{productId}/units": ({ params }, _state, context) =>
			context
				.state(unitProducts)
				.unitProducts.filter(row => row.productId === params.productId)
				.map(row => row.unitId),
		"PATCH /products/{productId}": ({ body, params }, state, context) =>
			listed(Object.assign(findOr404(state.products, params.productId!, "PRODUCT_NOT_FOUND"), body), context),
		"PATCH /products/{productId}/availability": ({ body, params }, _state, context) => {
			const allowed = body.unitId ? [body.unitId] : visibleUnitIds(context);
			const rows = context
				.state(unitProducts)
				.unitProducts.filter(row => row.productId === params.productId && allowed.includes(row.unitId));
			for (const row of rows) row.available = body.available;
			return { updatedCount: rows.length };
		},
		"PATCH /products/{productId}/option-groups/{groupId}": ({ body, params }, state) => {
			const group = Object.assign(groupOf(state, params), body);
			state.optionGroups.sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder));
			return group;
		},
		"PATCH /products/{productId}/option-groups/{groupId}/options/{optionId}": ({ body, params }, state) => {
			const group = groupOf(state, params);
			const option = Object.assign(findOr404(group.options, params.optionId!, "INVALID_OPTION_GROUP"), body);
			group.options.sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder));
			return option;
		},
		"PATCH /products/{productId}/options/{optionId}/availability": ({ body, params }, state, context) => {
			const options = state.optionGroups
				.filter(group => group.productId === params.productId)
				.flatMap(group => group.options);
			const option = findOr404(options, params.optionId!, "INVALID_OPTION_GROUP");
			if (!body.unitId) option.available = body.available;
			else {
				const row = context
					.state(unitProducts)
					.unitProducts.find(each => each.productId === params.productId && each.unitId === body.unitId);
				if (!row) return refuse(404, "PRODUCT_NOT_FOUND");
				const override = row.optionOverrides.find(each => each.optionId === option.id);
				if (override) override.available = body.available;
				else
					row.optionOverrides.push({
						available: body.available,
						description: null,
						imageUrl: null,
						maxPerItem: null,
						name: null,
						optionId: option.id,
						priceDeltaCents: null,
						sortOrder: null,
					});
			}
			return { available: body.available };
		},
		"PATCH /products/availability": ({ body }, state, context) => {
			const allowed = body.unitId ? [body.unitId] : visibleUnitIds(context);
			const ids = state.products
				.filter(
					product =>
						(!body.categoryId || product.categoryIds.includes(body.categoryId)) &&
						(!body.tagId || product.tagIds.includes(body.tagId)),
				)
				.map(product => product.id);
			const rows = context
				.state(unitProducts)
				.unitProducts.filter(row => ids.includes(row.productId) && allowed.includes(row.unitId));
			for (const row of rows) row.available = body.available;
			return { updatedCount: rows.length };
		},
		"POST /products": ({ body }, state, context) => {
			const { unitIds, ...fields } = body;
			const { company } = context.scenario;
			if (state.products.some(product => product.title.toLowerCase() === fields.title.toLowerCase()))
				return refuse(409, "PRODUCT_ALREADY_EXISTS");
			const product = makeProduct({ ...fields, companyId: company.slug, id: newId("product") });
			state.products.push(product);
			const sold = context.state(unitProducts);
			for (const unitId of unitIds ?? context.state(units).units.map(unit => unit.id))
				sold.unitProducts.push(
					makeUnitProduct({ id: `${product.id}-${unitId}`, productId: product.id, unitId }),
				);
			return listed(product, context);
		},
		"POST /products/{productId}/option-groups": ({ body, params }, state) => {
			const group = makeOptionGroup({ ...body, id: newId("group"), productId: params.productId! });
			state.optionGroups.push(group);
			return group;
		},
		"POST /products/{productId}/option-groups/{groupId}/options": ({ body, params }, state) => {
			const group = groupOf(state, params);
			const option = makeOption({ ...body, groupId: group.id, id: newId("option") });
			group.options.push(option);
			return option;
		},
		"POST /products/{productId}/option-groups/copy": ({ body, params }, state) => {
			const source = groupOf(state, { groupId: body.sourceGroupId, productId: body.sourceProductId });
			const id = newId("group");
			const group = {
				...source,
				id,
				options: source.options.map(option => ({ ...option, groupId: id, id: newId("option") })),
				productId: params.productId!,
				sortOrder: state.optionGroups.filter(each => each.productId === params.productId).length,
			};
			state.optionGroups.push(group);
			return group;
		},
		"PUT /products/{productId}/recipe": ({ body, params }, state) => {
			state.recipes[params.productId!] = body;
			return body;
		},
		"PUT /products/{productId}/units": ({ body, params }, _state, context) => {
			const sold = context.state(unitProducts);
			const allowed = visibleUnitIds(context);
			sold.unitProducts = sold.unitProducts.filter(
				row =>
					row.productId !== params.productId ||
					!allowed.includes(row.unitId) ||
					body.unitIds.includes(row.unitId),
			);
			for (const unitId of body.unitIds)
				if (!sold.unitProducts.some(row => row.productId === params.productId && row.unitId === unitId))
					sold.unitProducts.push(
						makeUnitProduct({
							id: `${params.productId}-${unitId}`,
							productId: params.productId!,
							unitId,
						}),
					);
			return body.unitIds;
		},
	},
);
export default products;
