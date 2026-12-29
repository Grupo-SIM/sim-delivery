import type { GetMarketingUtmLinks200 } from "@/lib/api/generated/api";
import { createdAt } from "../../company";
import { defineDomain, findOr404, newId, refuse, removeById, type Wire } from "../domain";

export type UtmLink = Wire<GetMarketingUtmLinks200[number]>;

export function makeUtmLink(changes: Partial<UtmLink> = {}): UtmLink {
	return {
		campaign: "verao",
		content: null,
		createdAt,
		destinations: [],
		id: "utm-link",
		medium: "social",
		path: "influencers/fulano",
		source: "ig",
		updatedAt: createdAt,
		...changes,
	};
}

const PATH = /^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*){0,5}$/;

/** The stored link, or the refusal of the API. Destinations without a unit or URL mean the home page and are dropped. */
function save(links: UtmLink[], link: UtmLink, body: Partial<UtmLink>) {
	if (!PATH.test(body.path!)) return refuse(422, "UTM_LINK_INVALID_PATH");
	if (links.some(each => each !== link && each.path === body.path)) return refuse(409, "UTM_LINK_PATH_TAKEN");
	const destinations = (body.destinations ?? []).filter(({ unitSlug, url }) => unitSlug || url);
	return Object.assign(link, body, { destinations });
}

const marketing = defineDomain("marketing", () => ({ links: [makeUtmLink()] }), {
	"DELETE /marketing/utm-links/{id}": ({ params }, state) => {
		findOr404(state.links, params.id!, "UTM_LINK_NOT_FOUND");
		removeById(state.links, params.id!);
		return { ok: true };
	},
	"GET /marketing/utm-links": (_, state) => [...state.links].sort((a, b) => a.path.localeCompare(b.path)),
	"PATCH /marketing/utm-links/{id}": ({ body, params }, state) =>
		save(state.links, findOr404(state.links, params.id!, "UTM_LINK_NOT_FOUND"), body),
	"POST /marketing/utm-links": ({ body }, state) => {
		const link = makeUtmLink({ id: newId("utm-link") });
		const saved = save(state.links, link, body);
		if (saved === link) state.links.push(link);
		return saved;
	},
});
export default marketing;
