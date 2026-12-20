import { type CartItem, useCartStore } from "@/stores/cart";

interface CartTransfer {
	items: Omit<CartItem, "imageUrl">[];
	unitId: string;
}

const maxEncodedLength = 3000;

function toBase64Url(value: string): string {
	const bytes = new TextEncoder().encode(value);
	return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): string {
	const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
	return new TextDecoder().decode(Uint8Array.from(binary, char => char.charCodeAt(0)));
}

/** Encodes the current cart (without images) so a magic link opened in another browser can restore it. */
export function encodeCartForLink(): string | undefined {
	const { items, unitId } = useCartStore.getState();
	if (!unitId || items.length === 0) return undefined;
	const payload: CartTransfer = { items: items.map(({ imageUrl: _imageUrl, ...item }) => item), unitId };
	const encoded = toBase64Url(JSON.stringify(payload));
	return encoded.length <= maxEncodedLength ? encoded : undefined;
}

/** Restores a cart carried by a magic link, only when this browser has no cart of its own. */
export function restoreCartFromLink(encoded: string | undefined): void {
	if (!encoded || useCartStore.getState().items.length > 0) return;
	try {
		const parsed = JSON.parse(fromBase64Url(encoded)) as CartTransfer;
		if (typeof parsed.unitId !== "string" || !Array.isArray(parsed.items) || parsed.items.length === 0) return;
		useCartStore.setState({
			checkoutIdempotencyKey: null,
			items: parsed.items.map(item => ({ ...item, imageUrl: "" })),
			unitId: parsed.unitId,
		});
	} catch {
		// Malformed link payload: continue without a cart.
	}
}
