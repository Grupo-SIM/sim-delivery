import { createHmac } from "node:crypto";
import type { Api } from "./api";
import { prisma } from "./factories";
import type { ReceivedRequest } from "./fakes";

interface Id {
	id: string;
}

export interface Charge {
	/** Total the buyer pays. */
	amountCents: number;
	body: Record<string, unknown>;
	companyId: string;
	/** Idempotency key: the id of the payment attempt. */
	key: string;
	paymentId: string;
	refundedCents: number;
	status: string;
	transactionId: string;
}

const failure = (status: number, message: string, data: object = {}) =>
	Response.json({ message, ...data }, { status });
const secretOf = (companyId: string) => `webhook-secret-${companyId}`;
const platformOf = (companyId: string) => `platform-${companyId}`;

/**
 * SimIntPay with memory: registers any company, prices, charges and refunds. A charge keeps its status until the test
 * changes it, as the acquirer would. `buyerFeeCents` is added to every order; the server caches it for its labels only.
 */
export function useSimIntPay(api: Api, { buyerFeeCents = 0 }: { buyerFeeCents?: number } = {}) {
	const state = {
		buyerFeeCents,
		/** Status of the next card charges. */
		cardStatus: "COMPLETED",
		charges: [] as Charge[],
		coproductionCents: 0,
		/** Refuses everything, as when it is down. */
		offline: false,
		/** Refuses the refunds. */
		refusesRefunds: false,
		sellerFeeCents: 0,
	};
	const total = (body: ReceivedRequest["body"]) => Number(body?.amountCents) + state.buyerFeeCents;
	const view = (charge: Charge) => ({
		amountCents: Number(charge.body.amountCents),
		coproductionCents: state.coproductionCents,
		netAmountCents: Number(charge.body.amountCents) - state.sellerFeeCents,
		paymentId: charge.paymentId,
		pixContent: charge.body.paymentMethod === "PIX" ? `copia-e-cola-${charge.paymentId}` : null,
		qrCode: charge.body.paymentMethod === "PIX" ? `data:image/png;base64,${charge.paymentId}` : null,
		simintpayFeeCents: state.sellerFeeCents,
		status: charge.status,
		totalAmountCents: charge.amountCents,
		transactionId: charge.transactionId,
	});

	function registration(companyId: string, action: string | undefined) {
		if (action === "fees") {
			const none = { fixedValue: 0, percentageValue: 0 };
			return {
				additiveFees: {
					effective: { order: { fixedValue: state.buyerFeeCents, percentageValue: 0 }, product: none },
					revision: "1",
				},
				costs: [],
				disabledLanes: [],
				lanes: [],
				mode: "ADDITIVE_ONLY",
				version: "1",
			};
		}
		if (action === "compatibility") return { compatible: true, conflicts: [] };
		return {
			credentials: { accessToken: `token-${companyId}`, webhookSecret: secretOf(companyId) },
			id: `registration-${companyId}`,
			merchant: { id: `merchant-${companyId}` },
			platform: { id: platformOf(companyId), tag: `tag-${companyId}` },
			status: "READY",
		};
	}

	function charge(companyId: string, body: Record<string, unknown>) {
		const amountCents = total(body);
		if (body.expectedTotalCents !== amountCents)
			return failure(409, "o valor mudou", { code: "QUOTE_CHANGED", expectedTotalCents: amountCents });
		const id = crypto.randomUUID();
		const created: Charge = {
			amountCents,
			body,
			companyId,
			key: String(body.idempotencyKey),
			paymentId: `pay-${id}`,
			refundedCents: 0,
			status: body.paymentMethod === "PIX" ? "PENDING" : state.cardStatus,
			transactionId: `tx-${id}`,
		};
		state.charges.push(created);
		return view(created);
	}

	function refund(target: Charge, body: ReceivedRequest["body"]) {
		if (state.refusesRefunds) return failure(400, "saldo insuficiente para estornar");
		target.refundedCents += Number(body?.amountCents);
		return { transactionId: `refund-${target.paymentId}` };
	}

	function payments(companyId: string, { body, method }: ReceivedRequest, id?: string, action?: string) {
		if (id === "quote")
			return {
				additiveFeeCents: state.buyerFeeCents,
				additiveRevision: "1",
				baseAmountCents: Number(body?.amountCents),
				buyerInterestCents: 0,
				feeMode: "ADDITIVE_ONLY",
				netAmountCents: Number(body?.amountCents),
				sellerFeeCents: 0,
				totalAmountCents: total(body),
			};
		if (method === "POST" && !id) return charge(companyId, body!);
		const found = state.charges.find(each => each.companyId === companyId && each.paymentId === id);
		if (!found) return failure(404, "pagamento não encontrado");
		if (action === "refund") return refund(found, body);
		if (action === "cancel" && found.status === "PENDING") found.status = "CANCELED";
		return view(found);
	}

	function card(customerId: string, body: ReceivedRequest["body"]) {
		const number = String(body?.number);
		return {
			bin: number.slice(0, 6),
			brand: "visa",
			customerId,
			expiryMonth: "12",
			expiryYear: "2030",
			holderName: body?.holderName,
			last4: number.slice(-4),
			token: `token-of-${number.slice(-4)}`,
		};
	}

	api.backend.simpay.reply = request => {
		if (state.offline) return undefined;
		const [, scope, first, ...rest] = request.path.split("/");
		if (scope === "platform-registrations") return registration(first!, rest[0]);
		const [, companyId, resource, id, action] = rest;
		if (!resource) return { id: `merchant-${companyId}` };
		if (resource === "payments") return payments(companyId!, request, id, action);
		if (resource === "payment-attempts") {
			const found = state.charges.find(each => each.companyId === companyId && each.key === id);
			return found ? view(found) : failure(404, "tentativa não encontrada");
		}
		if (resource === "customers")
			return action ? card(id!, request.body) : { id: `dom-${request.body?.externalCustomerId}` };
		return undefined;
	};

	/** Event of a charge as SimIntPay sends it: signed over the raw text with the secret of the company. */
	function event(target: Charge, data: Record<string, unknown> = {}, secret = secretOf(target.companyId)) {
		const body = JSON.stringify({
			eventId: crypto.randomUUID(),
			externalMerchantId: target.companyId,
			kind: "payment.updated",
			paymentId: target.paymentId,
			platformId: platformOf(target.companyId),
			requestId: target.key,
			status: target.status,
			transactionId: target.transactionId,
			updatedAt: new Date().toISOString(),
			...data,
		});
		return {
			body,
			headers: {
				"content-type": "application/json",
				"x-simintpay-signature": createHmac("sha256", secret).update(body).digest("hex"),
			},
			params: { companyId: target.companyId },
		};
	}

	return Object.assign(state, {
		/** The latest charge of an order, by the attempt that made it. */
		chargeOf: async ({ id }: Id) => {
			const attempt = await prisma.paymentAttempt.findFirstOrThrow({
				orderBy: { createdAt: "desc" },
				where: { orderId: id },
			});
			const found = state.charges.find(({ key }) => key === attempt.id);
			if (!found) throw new Error(`SimIntPay never charged the order ${id}`);
			return found;
		},
		event,
		/** Settles the charge and tells the store, like a customer who pays the PIX. */
		settle: (target: Charge, status = "COMPLETED") => {
			target.status = status;
			return api.visitor.call("POST /integrations/simintpay/{companyId}/events", event(target));
		},
	});
}

export type SimIntPay = ReturnType<typeof useSimIntPay>;
