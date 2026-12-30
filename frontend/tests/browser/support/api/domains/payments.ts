import type { GetPaymentsCards200 } from "@/lib/api/generated/api";
import { createdAt } from "../../company";
import {
	type Context,
	defineDomain,
	findOr404,
	newId,
	refuse,
	removeById,
	reply,
	type Wire,
} from "../domain";
import type { Api } from "../server";
import customerOrders from "./customer-orders";
import orders from "./orders";

export type SavedCard = Wire<GetPaymentsCards200[number]>;

export const makeCard = (changes: Partial<SavedCard> = {}): SavedCard => ({
	brand: "Visa",
	expiryMonth: "08",
	expiryYear: "2099",
	holderCpfRequired: false,
	holderName: "MARIA SILVA",
	id: "card",
	isDefault: true,
	last4: "4242",
	nickname: null,
	...changes,
});

interface Payment {
	orderId: string;
	status: "confirmed" | "failed" | "processing";
	token: string;
}

function confirmOrder(orderId: string, context: Pick<Context, "state">) {
	const order = context.state(customerOrders).orders.find(each => each.id === orderId)!;
	order.status = "recebido";
	order.statusEvents = [{ createdAt, id: `${orderId}-paid`, status: "recebido" }];
}

/** The order to charge; only one awaiting payment can be. */
function payableOrder(orderId: string, context: Context) {
	const order = findOr404(context.state(customerOrders).orders, orderId, "ORDER_NOT_FOUND");
	if (order.status !== "awaiting_payment") throw refuse(409, "ORDER_NOT_PAYABLE");
	return order;
}

const payments = defineDomain(
	"payments",
	() => ({
		/** What the operator decides about the next card: a status, or the code of a refusal. */
		cardOutcome: "confirmed" as string,
		cards: [] as SavedCard[],
		payments: [] as Payment[],
	}),
	{
		"DELETE /payments/cards/{cardId}": ({ params }, state) => {
			const { id } = findOr404(state.cards, params.cardId!, "SAVED_CARD_NOT_FOUND");
			removeById(state.cards, id);
			return { id };
		},
		"GET /payments/cards": (_, state) => state.cards,
		"GET /payments/status/{token}": ({ params }, state) => {
			const payment = state.payments.find(each => each.token === params.token);
			return payment ? { status: payment.status } : refuse(404, "PAYMENT_NOT_FOUND");
		},
		"POST /payments/{orderId}/refund": ({ body, params }, state, context) => {
			const order = findOr404(context.state(orders).orders, params.orderId!, "ORDER_NOT_FOUND");
			if (!order.payment) throw refuse(409, "PAYMENT_NOT_REFUNDABLE");
			const previous = state.payments.find(each => each.orderId === order.id);
			if (previous) previous.status = "confirmed";
			const left = Number(order.total) - Number(order.refundedCents);
			const amount = Number((body as { amount?: number }).amount ?? left);
			order.refundedCents = Number(order.refundedCents) + amount;
			order.payment.status = order.refundedCents >= Number(order.total) ? "refunded" : "partially_refunded";
			order.refundPending = false;
			return {
				amount,
				createdAt,
				externalId: null,
				id: newId("refund"),
				method: (body as { method: string }).method,
				reason: (body as { reason?: string }).reason ?? null,
				status: "completed",
			};
		},
		"POST /payments/card": ({ body }, state, context) => {
			const order = payableOrder(body.orderId, context);
			const { cardOutcome } = state;
			if (cardOutcome !== "confirmed" && cardOutcome !== "processing")
				return reply(cardOutcome === "SAVED_CARD_REAUTH_REQUIRED" ? 409 : 422, { error: cardOutcome });
			const payment: Payment = { orderId: order.id, status: cardOutcome, token: newId("payment") };
			state.payments.push(payment);
			if (cardOutcome === "confirmed") confirmOrder(order.id, context);
			if (body.saveCard)
				state.cards.push(
					makeCard({
						id: newId("card"),
						last4: body.card.number.slice(-4),
						nickname: body.cardNickname ?? null,
					}),
				);
			return { status: payment.status, token: payment.token };
		},
		"POST /payments/pix": ({ body }, state, context) => {
			const order = payableOrder(body.orderId, context);
			const token = newId("payment");
			state.payments.push({ orderId: order.id, status: "processing", token });
			return {
				amount: order.total,
				pixContent: `00020126-pix-${order.id}`,
				pixQrcode: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E",
				token,
			};
		},
	},
);
export default payments;

/** The provider settles the last payment. Returns its token, to announce it: `/payments/status/<token>/events`. */
export function settlePayment(api: Api, status: "confirmed" | "failed") {
	const payment = api.state(payments).payments.at(-1)!;
	payment.status = status;
	if (status === "confirmed") confirmOrder(payment.orderId, api);
	return payment.token;
}
