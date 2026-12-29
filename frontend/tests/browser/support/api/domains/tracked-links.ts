import { defineDomain } from "../domain";

interface TrackedLink {
	campaign: string | null;
	content: string | null;
	medium: string | null;
	source: string | null;
	unitSlug: string | null;
	url: string | null;
}

/** Short links as a visitor opens them, by path; an unknown one is answered with null. */
const trackedLinks = defineDomain("tracked-links", () => ({ links: {} as Record<string, TrackedLink> }), {
	"GET /marketing/utm-links/resolve": ({ query }, state) => state.links[query.get("path")!] ?? null,
});
export default trackedLinks;
