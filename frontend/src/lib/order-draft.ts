import { getPublicUnits, postOrdersDrafts, postOrdersDraftsByDraftIdClaim } from "@/lib/api";
import { slug } from "@/lib/variant";
import { cartOf, useCartStore } from "@/stores/cart";
import { useDeliveryMethodStore } from "@/stores/delivery-method";

/**
 * Saves the buyer's cart as a server-side draft (not an order) so the sign-up magic link can be opened in any
 * browser. Failure is non-fatal: sign-in proceeds and only the cross-browser cart restore is lost.
 */
export async function createCartDraft(unitSlug: string): Promise<string | undefined> {
	if (!slug) return undefined;
	try {
		const units = await getPublicUnits({ slug });
		const unit = units.find(candidate => candidate.slug === unitSlug);
		if (!unit) return undefined;
		const { items } = cartOf(useCartStore.getState(), unit.id);
		if (items.length === 0) return undefined;
		const draft = await postOrdersDrafts({
			deliveryMethod: useDeliveryMethodStore.getState().methods[unit.id] ?? "delivery",
			items: items.map(({ imageUrl: _imageUrl, ...item }) => item),
			slug,
			unitSlug,
		});
		return draft.id;
	} catch {
		return undefined;
	}
}

/**
 * Claims the draft for the signed-in user and resumes its cart. A cart already present in this browser wins;
 * the draft is still claimed so it is associated to the account. Returns the unit slug to resume checkout at.
 */
export async function claimCartDraft(draftId: string): Promise<string | undefined> {
	try {
		const draft = await postOrdersDraftsByDraftIdClaim(draftId);
		const units = await getPublicUnits({ slug: slug ?? "" });
		const unit = units.find(candidate => candidate.slug === draft.unitSlug);
		if (!unit) return undefined;
		if (cartOf(useCartStore.getState(), unit.id).items.length > 0) return undefined;
		useCartStore.setState(state => ({
			carts: {
				...state.carts,
				[unit.id]: {
					checkoutIdempotencyKey: null,
					checkoutTracked: false,
					items: draft.items.map(item => ({
						...item,
						imageUrl: "",
						options: item.options.map(option => ({
							...option,
							priceDeltaCents: Number(option.priceDeltaCents),
							quantity: Number(option.quantity),
						})),
						priceCents: Number(item.priceCents),
						quantity: Number(item.quantity),
					})),
				},
			},
		}));
		useDeliveryMethodStore.getState().setMethod(unit.id, draft.deliveryMethod);
		return draft.unitSlug;
	} catch {
		return undefined;
	}
}
