import { t } from "elysia";

const ProductFee = t.Object({
	applicationScope: t.Union([t.Literal("order"), t.Literal("product")]),
	displayMode: t.Union([t.Literal("checkout_only"), t.Literal("embedded"), t.Literal("product_explicit")]),
	fixedValue: t.Number(),
	id: t.String({ maxLength: 100 }),
	name: t.String({ maxLength: 200 }),
	percentageValue: t.Number(),
});

export const OrderDraftItem = t.Object({
	id: t.String({ maxLength: 100, minLength: 1 }),
	lineKey: t.String({ maxLength: 1000, minLength: 1 }),
	note: t.String({ maxLength: 500 }),
	options: t.Array(
		t.Object({
			groupId: t.String({ maxLength: 100 }),
			groupName: t.String({ maxLength: 200 }),
			optionId: t.String({ maxLength: 100 }),
			optionName: t.String({ maxLength: 200 }),
			priceDeltaCents: t.Integer(),
			quantity: t.Integer({ minimum: 1 }),
		}),
		{ maxItems: 50 },
	),
	priceCents: t.Integer({ minimum: 0 }),
	productFees: t.Optional(t.Array(ProductFee, { maxItems: 20 })),
	productId: t.String({ maxLength: 100, minLength: 1 }),
	quantity: t.Integer({ maximum: 999, minimum: 1 }),
	title: t.String({ maxLength: 300 }),
});

/** Cart snapshot a buyer built before having an account. */
export const OrderDraftPayload = t.Object({
	couponCode: t.Optional(t.String({ maxLength: 100 })),
	deliveryMethod: t.Union([t.Literal("delivery"), t.Literal("pickup")]),
	items: t.Array(OrderDraftItem, { maxItems: 50, minItems: 1 }),
	slug: t.String({ minLength: 1 }),
	unitSlug: t.String({ minLength: 1 }),
});
export type OrderDraftPayload = typeof OrderDraftPayload.static;

export const CreateOrderDraftBody = OrderDraftPayload;
export type CreateOrderDraftBody = typeof CreateOrderDraftBody.static;

export const OrderDraftReturn = t.Object({ id: t.String() });
export type OrderDraftReturn = typeof OrderDraftReturn.static;

export const ClaimOrderDraftReturn = OrderDraftPayload;
export type ClaimOrderDraftReturn = typeof ClaimOrderDraftReturn.static;
