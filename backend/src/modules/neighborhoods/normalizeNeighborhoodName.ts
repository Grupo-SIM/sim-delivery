/** Canonical form used to compare neighborhood names typed by staff against the ones
 * a CEP lookup returns: no accents, no punctuation, single spaces, lower case. */
export function normalizeNeighborhoodName(name: string): string {
	return name
		.normalize("NFD")
		.replace(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, " ")
		.trim();
}
