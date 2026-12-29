import type { GetTags200 } from "@/lib/api/generated/api";
import { createdAt } from "../../company";
import { type Context, type Domain, defineDomain, findOr404, newId, removeById, type Wire } from "../domain";
import products, { visibleProducts } from "./products";

/** What the tag itself keeps; its products are joined when it is listed. */
export type TagRecord = Omit<Wire<GetTags200[number]>, "products">;

export function makeTag(changes: Partial<TagRecord> = {}): TagRecord {
	return {
		availableFrom: null,
		availableUntil: null,
		color: "#22c55e",
		companyId: "company",
		createdAt,
		id: "tag",
		name: "Etiqueta",
		updatedAt: createdAt,
		...changes,
	};
}

const listed = (tag: TagRecord, context: Context, unitId?: string | null) => ({
	...tag,
	products: visibleProducts(context, unitId)
		.filter(product => product.tagIds.includes(tag.id))
		.map(({ id, title }) => ({ id, title })),
});

const tags: Domain<{ tags: TagRecord[] }> = defineDomain(
	"tags",
	({ scenario: { company } }) => ({
		tags: [
			makeTag({ color: "#ef4444", companyId: company.slug, id: "novidade", name: "Novidade" }),
			makeTag({ companyId: company.slug, id: "vegano", name: "Vegano" }),
		],
	}),
	{
		"DELETE /tags/{tagId}": ({ params }, state, context) => {
			findOr404(state.tags, params.tagId!, "TAG_NOT_FOUND");
			removeById(state.tags, params.tagId!);
			for (const product of context.state(products).products)
				product.tagIds = product.tagIds.filter(id => id !== params.tagId);
			return { ok: true };
		},
		"GET /tags": ({ query }, state, context) => {
			const unitId = query.get("unitId");
			const restricted = Boolean(unitId) || !["owner", "superAdmin"].includes(context.scenario.role);
			return state.tags
				.toSorted((a, b) => a.name.localeCompare(b.name, "pt-BR"))
				.map(tag => listed(tag, context, unitId))
				.filter(tag => !restricted || tag.products.length > 0);
		},
		"PATCH /tags/{tagId}": ({ body, params }, state, context) =>
			listed(Object.assign(findOr404(state.tags, params.tagId!, "TAG_NOT_FOUND"), body), context),
		"POST /tags": ({ body }, state, context) => {
			const tag = makeTag({ ...body, companyId: context.scenario.company.slug, id: newId("tag") });
			state.tags.push(tag);
			return listed(tag, context);
		},
	},
);
export default tags;
