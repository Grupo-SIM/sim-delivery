import { create } from "zustand";
import { persist } from "zustand/middleware";
import { trackMetaEvent } from "@/lib/meta-pixel";
import type { ProductFee } from "@/lib/platform-fees";
import { displayedUnitPrice } from "@/lib/platform-fees";

export interface SelectedOption {
	groupId: string;
	groupName: string;
	optionId: string;
	optionName: string;
	/** Number of times this option was chosen (for multi/stepper groups). */
	quantity: number;
	priceDeltaCents: number;
}

/** A line in the cart. `lineKey` is the stable identity (unit-product id + options hash). */
export interface CartItem {
	id: string;
	imageUrl: string;
	/** Unique key per distinct combination of product + selected options. */
	lineKey: string;
	note: string;
	options: SelectedOption[];
	/** Total price in cents including option deltas (base + Σ deltas*qty). */
	priceCents: number;
	productId: string;
	productFees?: ProductFee[];
	quantity: number;
	title: string;
}

/** Fields needed to seed a new line; quantity/note/lineKey are managed by the store. */
export type CartItemInput = Omit<CartItem, "lineKey" | "note" | "quantity">;

/** The shopping cart of one unit. */
export interface UnitCart {
	checkoutIdempotencyKey: string | null;
	/** True once InitiateCheckout fired for this cart; survives cart edits and signup round-trips, reset by clear(). */
	checkoutTracked: boolean;
	items: CartItem[];
}

export const EMPTY_CART: UnitCart = { checkoutIdempotencyKey: null, checkoutTracked: false, items: [] };

export interface CartState {
	/** Carts by unit id: each unit keeps its own cart. */
	carts: Record<string, UnitCart>;
	syncImages: (unitId: string, products: { id: string; imageUrl: string }[]) => void;
	addItem: (unitId: string, item: CartItemInput, quantity?: number, note?: string) => void;
	clear: (unitId: string) => void;
	/** Stable request key for the current cart of the unit, persisted across checkout refreshes. */
	getCheckoutIdempotencyKey: (unitId: string) => string;
	markCheckoutTracked: (unitId: string) => void;
	removeItem: (unitId: string, lineKey: string) => void;
	replaceItem: (unitId: string, lineKey: string, item: CartItemInput, quantity: number, note: string) => void;
	setNote: (unitId: string, lineKey: string, note: string) => void;
	setQuantity: (unitId: string, lineKey: string, quantity: number) => void;
}

/** Cart of a unit, or a stable empty cart when it has none. */
export function cartOf(state: Pick<CartState, "carts">, unitId: string | null | undefined): UnitCart {
	return (unitId && state.carts[unitId]) || EMPTY_CART;
}

export function makeLineKey(id: string, options: SelectedOption[]): string {
	const sorted = [...options]
		.sort((a, b) => a.optionId.localeCompare(b.optionId))
		.map(o => `${o.optionId}:${o.quantity}`)
		.join("|");
	return sorted ? `${id}::${sorted}` : id;
}

function withCart(state: CartState, unitId: string, cart: UnitCart): Pick<CartState, "carts"> {
	return { carts: { ...state.carts, [unitId]: cart } };
}

export const useCartStore = create<CartState>()(
	persist(
		(set, get) => ({
			addItem: (unitId, item, quantity = 1, note = "") => {
				if (!Number.isFinite(quantity) || quantity <= 0) return;
				set(state => {
					const cart = cartOf(state, unitId);
					const lineKey = makeLineKey(item.id, item.options);
					const existing = cart.items.find(line => line.lineKey === lineKey);
					const items = existing
						? cart.items.map(line =>
								line.lineKey === lineKey ? { ...line, quantity: line.quantity + quantity } : line,
							)
						: [...cart.items, { ...item, lineKey, note, quantity }];
					return withCart(state, unitId, {
						...cart,
						checkoutIdempotencyKey: null,
						items,
					});
				});
				trackMetaEvent("AddToCart", {
					content_ids: [item.productId],
					content_type: "product",
					contents: [{ id: item.productId, quantity }],
					currency: "BRL",
					value: (displayedUnitPrice(item.priceCents, item.productFees ?? []) * quantity) / 100,
				});
			},
			carts: {},
			clear: unitId =>
				set(state => {
					if (!(unitId in state.carts)) return state;
					const { [unitId]: _removed, ...carts } = state.carts;
					return { carts };
				}),
			getCheckoutIdempotencyKey: unitId => {
				const existing = cartOf(get(), unitId).checkoutIdempotencyKey;
				if (existing) return existing;

				const checkoutIdempotencyKey = globalThis.crypto.randomUUID();
				set(state => withCart(state, unitId, { ...cartOf(state, unitId), checkoutIdempotencyKey }));
				return checkoutIdempotencyKey;
			},
			markCheckoutTracked: unitId =>
				set(state => withCart(state, unitId, { ...cartOf(state, unitId), checkoutTracked: true })),
			removeItem: (unitId, lineKey) =>
				set(state => {
					const cart = cartOf(state, unitId);
					const items = cart.items.filter(line => line.lineKey !== lineKey);
					if (items.length === 0) {
						if (!(unitId in state.carts)) return state;
						const { [unitId]: _removed, ...carts } = state.carts;
						return { carts };
					}
					return withCart(state, unitId, { ...cart, checkoutIdempotencyKey: null, items });
				}),
			replaceItem: (unitId, lineKey, item, quantity, note) =>
				set(state => {
					const cart = cartOf(state, unitId);
					const base = cart.items.filter(line => line.lineKey !== lineKey);
					const nextLineKey = makeLineKey(item.id, item.options);
					const existing = base.find(line => line.lineKey === nextLineKey);
					const items = existing
						? base.map(line =>
								line.lineKey === nextLineKey ? { ...line, quantity: line.quantity + quantity } : line,
							)
						: [...base, { ...item, lineKey: nextLineKey, note, quantity }];
					return withCart(state, unitId, { ...cart, checkoutIdempotencyKey: null, items });
				}),
			setNote: (unitId, lineKey, note) =>
				set(state => {
					const cart = cartOf(state, unitId);
					// Fields send their value back when they open: the same note is not a change of the cart.
					if (!cart.items.some(line => line.lineKey === lineKey && line.note !== note)) return state;
					return withCart(state, unitId, {
						...cart,
						checkoutIdempotencyKey: null,
						items: cart.items.map(line => (line.lineKey === lineKey ? { ...line, note } : line)),
					});
				}),
			setQuantity: (unitId, lineKey, quantity) => {
				if (quantity <= 0) {
					get().removeItem(unitId, lineKey);
					return;
				}
				set(state => {
					const cart = cartOf(state, unitId);
					if (!cart.items.some(line => line.lineKey === lineKey)) return state;
					return withCart(state, unitId, {
						...cart,
						checkoutIdempotencyKey: null,
						items: cart.items.map(line => (line.lineKey === lineKey ? { ...line, quantity } : line)),
					});
				});
			},
			syncImages: (unitId, products) =>
				set(state => {
					const cart = cartOf(state, unitId);
					if (cart.items.length === 0) return state;
					const images = new Map(products.map(product => [product.id, product.imageUrl]));
					let changed = false;
					const items = cart.items.map(item => {
						const imageUrl = images.get(item.id);
						if (imageUrl === undefined || imageUrl === item.imageUrl) return item;
						changed = true;
						return { ...item, imageUrl };
					});
					return changed ? withCart(state, unitId, { ...cart, items }) : state;
				}),
		}),
		{
			migrate: persisted => {
				const old = persisted as {
					carts?: Record<string, UnitCart>;
					checkoutIdempotencyKey?: string | null;
					checkoutTracked?: boolean;
					items?: CartItem[];
					unitId?: string | null;
				};
				if (old?.carts) return old;
				const items = old?.items ?? [];
				const unitId = old?.unitId ?? null;
				return {
					carts:
						unitId && items.length > 0
							? {
									[unitId]: {
										checkoutIdempotencyKey: old?.checkoutIdempotencyKey ?? null,
										checkoutTracked: Boolean(old?.checkoutTracked),
										items,
									},
								}
							: {},
				};
			},
			name: "cart",
			version: 1,
		},
	),
);

/** Total number of units across all lines. */
export function cartCount(items: CartItem[]) {
	return items.reduce((sum, line) => sum + line.quantity, 0);
}

/** Cart subtotal in cents. */
export function cartTotalCents(items: CartItem[]) {
	return items.reduce((sum, line) => sum + line.priceCents * line.quantity, 0);
}

export function cartDisplayTotalCents(items: CartItem[]) {
	return items.reduce(
		(sum, line) => sum + displayedUnitPrice(line.priceCents, line.productFees) * line.quantity,
		0,
	);
}
