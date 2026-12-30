import type { MenuItem, MenuSection } from "./types";

const MAX_SUGGESTIONS = 6;

/** Suggests menu items not yet in the cart, prioritizing cashback deals (docs/08). */
export function hasEffectiveOptions(item: MenuItem): boolean {
	return item.optionGroups.some(group => group.options.length > 0);
}

/** A zero base price means the item price is defined by its selected options. */
export function hasBasePrice(item: MenuItem): boolean {
	return Number(item.priceCents) > 0;
}

export function getCartSuggestions(sections: MenuSection[], itemIds: string[]): MenuItem[] {
	const inCart = new Set(itemIds);
	const candidates: MenuItem[] = [];
	for (const section of sections) {
		for (const item of section.items) {
			if (!inCart.has(item.id)) candidates.push(item);
		}
	}
	candidates.sort((a, b) => Number(b.cashbackPercent != null) - Number(a.cashbackPercent != null));
	return candidates.slice(0, MAX_SUGGESTIONS);
}
