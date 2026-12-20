import { getPublicUnits, postOrdersDrafts, postOrdersDraftsByDraftIdClaim } from "@/lib/api";
import { slug } from "@/lib/variant";
import { useCartStore } from "@/stores/cart";
import { useDeliveryMethodStore } from "@/stores/delivery-method";

/**
 * Saves the buyer's cart as a server-side draft (not an order) so the sign-up magic link can be opened in any
 * browser. Failure is non-fatal: sign-in proceeds and only the cross-browser cart restore is lost.
 */
export async function createCartDraft(unitSlug: string): Promise<string | undefined> {
	const { items, unitId } = useCartStore.getState();
	if (!slug || !unitId || items.length === 0) return undefined;
	try {
		const draft = await postOrdersDrafts({
			deliveryMethod: useDeliveryMethodStore.getState().methods[unitId] ?? "delivery",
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
		if (useCartStore.getState().items.length > 0) return undefined;
		const units = await getPublicUnits({ slug: slug ?? "" });
		const unit = units.find(candidate => candidate.slug === draft.unitSlug);
		if (!unit) return undefined;
		useCartStore.setState({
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
			unitId: unit.id,
		});
		useDeliveryMethodStore.getState().setMethod(unit.id, draft.deliveryMethod);
		return draft.unitSlug;
	} catch {
		return undefined;
	}
}
