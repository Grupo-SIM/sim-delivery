import type { GetOrdersByOrderIdTrack200, PostOrders200, PostOrdersDrafts200 } from "@/lib/api/generated/api";
import { createdAt } from "../../company";
import { type Context, defineDomain, findOr404, newId, refuse, type Wire } from "../domain";
import customers from "./customers";
import storefront from "./public";
import units from "./units";

/** An order as its customer follows it; the panel's board is in `orders`. */
export type CustomerOrder = Wire<GetOrdersByOrderIdTrack200>;
type OrderItem = CustomerOrder["items"][number];

interface SentItem {
	note?: string;
	options?: { optionId: string; quantity: number }[];
	quantity: number;
	unitProductId: string;
}

export interface VisibleFee {
	amountCents: number;
	components?: { amountCents: number; name: string }[];
	id: string;
	name: string;
}

export const makeOrderItem = (changes: Partial<OrderItem> = {}): OrderItem => ({
	id: "order-item",
	imageUrl: null,
	note: null,
	options: [],
	orderId: "order",
	productId: "product",
	productName: "Produto",
	quantity: 1,
	total: 2000,
	unitPrice: 2000,
	...changes,
});

export const makeOrder = (changes: Partial<CustomerOrder> = {}): CustomerOrder => ({
	cancelReason: null,
	createdAt,
	deliveryCode: "7391",
	deliveryMethod: "delivery",
	displayNumber: 42,
	estimatedDeliveryFromAt: null,
	estimatedDeliveryToAt: null,
	estimatedStatusCompletionAt: null,
	hasOrderReview: false,
	id: "order",
	items: [makeOrderItem()],
	problemReason: null,
	reviewedProductIds: [],
	status: "recebido",
	statusEvents: [{ createdAt, id: "event", status: "recebido" }],
	total: 2500,
	unitName: "Unidade",
	unitSlug: "centro",
	...changes,
});

/** Lines of a cart priced with the menu the store shows. */
function priceItems(sent: SentItem[], context: Context) {
	const { menu, menus } = context.state(storefront);
	const products = [menu, ...Object.values(menus)].flat().flatMap(section => section.items);
	return sent.map(({ options = [], quantity, unitProductId }) => {
		const product = products.find(item => item.id === unitProductId);
		if (!product) throw refuse(422, "INVALID_ITEM");
		const available = product.optionGroups.flatMap(group => group.options);
		const extras = options.reduce((sum, chosen) => {
			const option = available.find(each => each.id === chosen.optionId);
			if (!option) throw refuse(422, "INVALID_OPTIONS");
			return sum + Number(option.priceDeltaCents) * chosen.quantity;
		}, 0);
		return { product, total: (Number(product.priceCents) + extras) * quantity };
	});
}

const customerOrders = defineDomain(
	"customer-orders",
	({ scenario: { company } }) => ({
		/** Carts saved to follow the sign-in link into another browser, by id. */
		drafts: {} as Record<string, Record<string, unknown>>,
		/** Fees charged on top of the prices. */
		fees: [] as VisibleFee[],
		/** Orders already created, by idempotency key. */
		keys: {} as Record<string, string>,
		orders: [makeOrder({ unitName: company.unit })],
		/** Difference between the quote and the stored order: the provider repriced it in between. */
		repricedByCents: 0,
	}),
	{
		"GET /orders/{orderId}/track": ({ params }, state) =>
			findOr404(state.orders, params.orderId!, "ORDER_NOT_FOUND"),
		"GET /orders/mine": (_, state) =>
			state.orders.map(order => ({
				createdAt: order.createdAt,
				deliveryMethod: order.deliveryMethod,
				displayNumber: order.displayNumber,
				id: order.id,
				itemsCount: order.items.reduce((sum, item) => sum + Number(item.quantity), 0),
				status: order.status,
				total: order.total,
				unitName: order.unitName,
				unitSlug: order.unitSlug,
			})),
		"POST /orders": ({ body }, state, context) => {
			const unit = context.state(units).units.find(each => each.slug === body.unitSlug);
			if (!unit) return refuse(404, "UNIT_NOT_FOUND");
			if (!unit.isOpenNow) return refuse(409, "UNIT_CLOSED");
			const { coupons, freight } = context.state(storefront);
			const lines = priceItems(body.items, context);
			const subtotal = lines.reduce((sum, line) => sum + line.total, 0);
			const coupon = body.couponCode ? coupons[body.couponCode] : undefined;
			const discountCents = Number(coupon?.discountCents ?? 0);
			const { addresses = [] } = context.state(customers).customer ?? {};
			const address = addresses.find(each => each.id === body.addressId);
			if (body.deliveryMethod === "delivery" && !address) return refuse(422, "DELIVERY_ADDRESS_REQUIRED");
			const deliveryFee =
				body.deliveryMethod === "pickup"
					? 0
					: address?.latitude != null
						? Number(freight.deliveryFee)
						: Number(unit.deliveryFee);
			const feeTotal = state.fees.reduce((sum, fee) => sum + fee.amountCents, 0);
			const redeemed = (body.redeemCashbackCents ?? 0) + (body.redeemLoyaltyPoints ?? 0);
			const total =
				Math.max(0, subtotal - discountCents - redeemed) + deliveryFee + feeTotal + state.repricedByCents;

			let order = state.orders.find(each => each.id === state.keys[body.idempotencyKey]);
			if (!order) {
				const id = newId("order");
				const status = total > 0 ? "awaiting_payment" : "recebido";
				order = makeOrder({
					deliveryMethod: body.deliveryMethod,
					displayNumber: 43,
					id,
					items: lines.map((line, index) =>
						makeOrderItem({
							id: `${id}-${index}`,
							note: body.items[index].note ?? null,
							orderId: id,
							productId: line.product.productId,
							productName: line.product.title,
							quantity: body.items[index].quantity,
							total: line.total,
							unitPrice: line.total / body.items[index].quantity,
						}),
					),
					status,
					statusEvents: total > 0 ? [] : [{ createdAt, id: `${id}-event`, status }],
					total,
					unitName: unit.name,
					unitSlug: unit.slug,
				});
				state.orders.unshift(order);
				state.keys[body.idempotencyKey] = id;
			}
			return {
				addressId: address?.id ?? null,
				buyerFeeTotalCents: feeTotal,
				cancelReason: null,
				cashbackCentsRedeemed: body.redeemCashbackCents ?? 0,
				companyId: unit.companyId,
				couponId: coupon?.couponId ?? null,
				createdAt,
				customerId: "customer",
				deliveryFee,
				deliveryMethod: order.deliveryMethod,
				discountCents,
				displayNumber: order.displayNumber,
				estimatedStatusCompletionAt: null,
				id: order.id,
				items: order.items.map(({ imageUrl: _, ...item }) => item),
				loyaltyPointsRedeemed: body.redeemLoyaltyPoints ?? 0,
				preparedById: null,
				problemReason: null,
				refundPending: false,
				status: order.status,
				subtotal,
				total: order.total,
				unitId: unit.id,
				updatedAt: createdAt,
			} satisfies Wire<PostOrders200>;
		},
		"POST /orders/drafts": ({ body }, state) => {
			const id = newId("draft");
			state.drafts[id] = body;
			return { id } satisfies PostOrdersDrafts200;
		},
		"POST /orders/drafts/{draftId}/claim": ({ params }, state) =>
			state.drafts[params.draftId!] ?? refuse(404, "ORDER_NOT_FOUND"),
		"POST /orders/fees/quote": ({ body }, state, context) => {
			const subtotal = priceItems(body.items, context).reduce((sum, line) => sum + line.total, 0);
			const base = subtotal - (body.discountCents ?? 0) + (body.deliveryFeeCents ?? 0);
			const visible = state.fees.reduce((sum, fee) => sum + fee.amountCents, 0);
			return {
				baseAmountCents: base,
				buyerFeeTotalCents: visible,
				embeddedFeeTotalCents: 0,
				fees: state.fees.map(fee => ({
					...fee,
					applicationScope: "order",
					configuredFixed: fee.amountCents,
					configuredPercentage: 0,
					displayMode: "checkout_only",
					items: [],
				})),
				totalAmountCents: base + visible,
				visibleFeeTotalCents: visible,
			};
		},
	},
);
export default customerOrders;
