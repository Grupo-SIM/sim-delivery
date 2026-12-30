import type {
	GetOrders200,
	GetOrdersByOrderIdReceipt200,
	PatchOrdersByOrderIdStatusMutationRequest,
} from "@/lib/api/generated/api";
import { type Company, createdAt, unitId } from "../../company";
import { type Context, defineDomain, findOr404, refuse, type Wire } from "../domain";
import receiptTemplate from "./receipt-template";
import units from "./units";

export type Order = Wire<GetOrders200[number]>;
export type OrderItem = Order["items"][number];

export function makeItem(changes: Partial<OrderItem> = {}): OrderItem {
	return {
		displayTotal: 2000,
		displayUnitPrice: 2000,
		id: "item",
		imageUrl: null,
		note: null,
		options: [],
		orderId: "order",
		productId: "product",
		productName: "Bolo de rolo",
		quantity: 1,
		total: 2000,
		unitPrice: 2000,
		...changes,
	};
}

/** A paid delivery order the store has just received: R$ 20,00 of items plus R$ 5,00 of delivery. */
export function makeOrder(company: Company, changes: Partial<Order> = {}): Order {
	return {
		address: {
			addressLine: "Rua das Flores",
			city: "Recife",
			complement: null,
			neighborhood: "Boa Vista",
			number: "77",
			reference: "Portão azul",
			state: "PE",
			zipCode: "50050000",
		},
		addressId: "address",
		buyerFeeTotalCents: 0,
		cancelReason: null,
		canRestoreStock: false,
		cashbackCentsRedeemed: 0,
		companyId: company.slug,
		couponCode: null,
		couponId: null,
		couponType: null,
		couponValue: null,
		createdAt,
		customerId: "customer",
		customerName: "Maria Silva",
		customerPhone: "5581911111111",
		delivery: null,
		deliveryCode: "4321",
		deliveryFee: 500,
		deliveryMethod: "delivery",
		discountCents: 0,
		displayNumber: 42,
		estimatedStatusCompletionAt: null,
		fees: [],
		id: "order",
		items: [makeItem()],
		loyaltyPointsRedeemed: 0,
		merchantAmountCents: 2500,
		origin: null,
		payment: { status: "confirmed" },
		preparedBy: null,
		problemReason: null,
		refundedCents: 0,
		refundPending: false,
		status: "recebido",
		subtotal: 2000,
		total: 2500,
		unitId: unitId(company),
		unitName: company.unit,
		unitPrepTimeMaxMinutes: 30,
		unitPrepTimeMinMinutes: 20,
		updatedAt: createdAt,
		...changes,
	};
}

/** Orders of the units the account works in, as the API limits them. */
function visibleOrders(orders: Order[], { scenario, state }: Context) {
	if (scenario.role === "owner" || scenario.role === "superAdmin") return orders;
	const assigned = state(units)
		.units.filter(unit => scenario.assignedUnits.includes(unit.slug))
		.map(unit => unit.id);
	return orders.filter(
		order =>
			assigned.includes(order.unitId) &&
			(scenario.role !== "courier" || order.delivery?.courierId === "user"),
	);
}

function receiptOf(order: Order, context: Context): Wire<GetOrdersByOrderIdReceipt200> {
	return {
		address: order.address,
		buyerFeeTotalCents: order.buyerFeeTotalCents,
		cashbackCentsRedeemed: order.cashbackCentsRedeemed,
		companyName: context.scenario.company.name,
		createdAt: order.createdAt,
		customer: { cpf: null, name: order.customerName, phone: order.customerPhone },
		deliveryCode: order.deliveryCode,
		deliveryFee: order.deliveryFee,
		deliveryMethod: order.deliveryMethod,
		discountCents: order.discountCents,
		displayNumber: order.displayNumber,
		estimatedDeliveryAt: null,
		fees: [],
		id: order.id,
		isFirstOrder: false,
		items: order.items.map(({ imageUrl: _, orderId: __, productId: ___, options, ...item }) => ({
			...item,
			options: options.map(({ groupName, optionName, priceDeltaCents, quantity }) => ({
				groupName,
				optionName,
				priceDeltaCents,
				quantity,
			})),
		})),
		loyaltyPointsRedeemed: order.loyaltyPointsRedeemed,
		payment: { amount: order.total, method: "pix", refundedAmount: 0, status: "confirmed" },
		preparedBy: order.preparedBy,
		status: order.status,
		subtotal: order.subtotal,
		template: structuredClone(context.state(receiptTemplate).template),
		total: order.total,
		unit: { id: order.unitId, name: order.unitName },
	};
}

/** Orders as the panel sees them; the customer's own are in `customer-orders`. */
const orders = defineDomain(
	"orders",
	({ scenario: { company } }) => ({
		/** People the kitchen assignment can name, by id. */
		cooks: { cook: "Clara Cozinha" } as Record<string, string>,
		orders: [makeOrder(company)],
		/** When true, cancelling a paid order leaves the refund pending instead of settling it. */
		refundRefused: false,
	}),
	{
		"GET /orders": ({ query }, state, context) => {
			const search = query.get("search")?.toLowerCase();
			return visibleOrders(state.orders, context).filter(
				order =>
					(!query.get("unitId") || order.unitId === query.get("unitId")) &&
					(!query.get("customerId") || order.customerId === query.get("customerId")) &&
					(!query.get("utmSource") || order.origin?.first.source === query.get("utmSource")) &&
					(!query.get("utmMedium") || order.origin?.first.medium === query.get("utmMedium")) &&
					(!query.get("utmContent") || order.origin?.first.content === query.get("utmContent")) &&
					(!query.get("from") || order.createdAt.slice(0, 10) >= query.get("from")!.slice(0, 10)) &&
					(!query.get("to") || order.createdAt.slice(0, 10) <= query.get("to")!.slice(0, 10)) &&
					(!search || order.customerName.toLowerCase().includes(search) || order.id === search),
			);
		},
		"GET /orders/{orderId}/receipt": ({ params }, state, context) =>
			receiptOf(findOr404(visibleOrders(state.orders, context), params.orderId!, "ORDER_NOT_FOUND"), context),
		"PATCH /orders/{orderId}/status": ({ body, params }, state, context) => {
			const change = body as PatchOrdersByOrderIdStatusMutationRequest;
			const order = findOr404(visibleOrders(state.orders, context), params.orderId!, "ORDER_NOT_FOUND");
			if (order.status === "cancelado" && order.payment?.status === "refunded")
				return refuse(409, "ORDER_REFUNDED");
			if (change.status === "cancelado") {
				order.cancelReason = change.cancelReason ?? null;
				if (order.payment && ["confirmed", "partially_refunded"].includes(order.payment.status)) {
					if (state.refundRefused && (change.refund?.method ?? "gateway") === "gateway") {
						order.refundPending = true;
					} else {
						const left = Number(order.total) - Number(order.refundedCents);
						order.refundedCents = Number(order.refundedCents) + Number(change.refund?.amount ?? left);
						order.payment.status =
							order.refundedCents === Number(order.total) ? "refunded" : "partially_refunded";
						order.refundPending = false;
					}
				}
			}
			if (change.preparedById !== undefined)
				order.preparedBy = change.preparedById
					? { id: change.preparedById, name: state.cooks[change.preparedById] ?? "Cozinha" }
					: null;
			const minutes = change.estimatedMinutes;
			if (minutes !== undefined || order.status !== change.status || change.preparedById === undefined)
				order.estimatedStatusCompletionAt =
					minutes === undefined ? null : new Date(Date.now() + Number(minutes) * 60_000).toISOString();
			order.problemReason = change.status === "problema" ? (change.problemReason ?? null) : null;
			order.status = change.status;
			const {
				address: _address,
				canRestoreStock: _canRestoreStock,
				couponCode: _code,
				couponType: _type,
				couponValue: _value,
				customerName: _name,
				customerPhone: _phone,
				delivery: _delivery,
				deliveryCode: _deliveryCode,
				items,
				merchantAmountCents: _merchant,
				origin: _origin,
				payment: _payment,
				preparedBy,
				refundedCents: _refunded,
				unitName: _unitName,
				unitPrepTimeMaxMinutes: _max,
				unitPrepTimeMinMinutes: _min,
				...answer
			} = order;
			return {
				...answer,
				items: items.map(({ imageUrl: _image, ...item }) => item),
				preparedById: preparedBy?.id ?? null,
			};
		},
		"POST /orders/close-day": () => ({ orderBoardStartedAt: createdAt }),
	},
);
export default orders;
