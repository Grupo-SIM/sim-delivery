import { createHash } from "node:crypto";
import { quoteOrderCharge } from "@/modules/platformFees/chargeQuote";
import { DomainError } from "@/shared/errors";
import { paymentProviderErrorDescription } from "@/shared/infra/paymentProviderError";
import {
	isApprovedSimpayStatus,
	isFailedSimpayStatus,
	type SimpayChargeAmounts,
	type SimpayClient,
} from "@/shared/infra/simpay";
import type { PrismaInstance } from "@/shared/infra/sql";
import { PaymentErrors } from "../errors";
import { ApplySimpayPaymentStatus } from "./ApplySimpayPaymentStatus";
import type { PayingCustomerContext } from "./resolvePayingCustomer";

/** Fixes the order of the hashed fields: sorting the keys of an object must not disown the attempts already stored. */
const HASHED_FIELDS = [
	"orderId",
	"companyId",
	"method",
	"amountCents",
	"baseAmountCents",
	"merchantAmountCents",
	"platformFeeCents",
	"itemsAmountCents",
	"deliveryAmountCents",
];
const active = ["preparing", "submitting", "pending"];
/** Merchant base of an order (items after discounts + freight); SimIntPay prices the buyer total from it. */
export function orderChargeBase(order: PayingCustomerContext["order"]) {
	const deliveryAmountCents = order.deliveryFee ?? 0;
	const itemsAmountCents = order.total - order.buyerFeeTotalCents - deliveryAmountCents;
	if (itemsAmountCents < 0 || deliveryAmountCents < 0)
		throw new DomainError(PaymentErrors.PAYMENT_PROCESSING);
	return { amountCents: itemsAmountCents + deliveryAmountCents, deliveryAmountCents, itemsAmountCents };
}
/** SimIntPay charge body for an attempt: the frozen base, the order lines, and the quoted total it must still match. */
export function attemptCharge(
	attempt: {
		amountCents: number;
		baseAmountCents: number | null;
		deliveryAmountCents: number | null;
		itemsAmountCents: number | null;
	},
	items?: { id: string; quantity: number; unitPrice: number }[],
) {
	if (
		attempt.baseAmountCents == null ||
		attempt.itemsAmountCents == null ||
		attempt.deliveryAmountCents == null
	)
		throw new DomainError(PaymentErrors.PAYMENT_PROCESSING);
	return {
		charge: {
			amountCents: attempt.baseAmountCents,
			deliveryAmountCents: attempt.deliveryAmountCents,
			...(items?.length
				? {
						items: items.map(item => ({
							key: item.id,
							quantity: item.quantity,
							unitPriceCents: item.unitPrice,
						})),
					}
				: {}),
			itemsAmountCents: attempt.itemsAmountCents,
		},
		expectedTotalCents: attempt.amountCents,
	};
}
export async function startPaymentAttempt(
	db: PrismaInstance,
	context: PayingCustomerContext,
	method: string,
) {
	const base = orderChargeBase(context.order);
	const data = {
		amountCents: context.order.total,
		baseAmountCents: base.amountCents,
		companyId: context.companyId,
		deliveryAmountCents: base.deliveryAmountCents,
		itemsAmountCents: base.itemsAmountCents,
		method,
		orderId: context.order.id,
	};
	const hash = (value: object) =>
		createHash("sha256").update(JSON.stringify(value, HASHED_FIELDS)).digest("hex");
	const requestHash = hash(data);
	const saved = await db.paymentAttempt.findFirst({
		where: { orderId: data.orderId, state: { in: active } },
	});
	if (saved) {
		if (
			saved.baseAmountCents == null
				? !legacyHashes(hash, data).includes(saved.requestHash)
				: saved.requestHash !== requestHash
		)
			throw new DomainError(PaymentErrors.PAYMENT_PROCESSING);
		return { attempt: saved, created: false };
	}
	try {
		return { attempt: await db.paymentAttempt.create({ data: { ...data, requestHash } }), created: true };
	} catch (error) {
		if ((error as { code?: string }).code !== "P2002") throw error;
		throw new DomainError(PaymentErrors.PAYMENT_PROCESSING);
	}
}
/** Hash of an attempt created under the retired allocation contract, so an in-flight one is still recovered, not duplicated. */
function legacyHashes(
	hash: (value: object) => string,
	data: {
		orderId: string;
		companyId: string;
		method: string;
		amountCents: number;
		itemsAmountCents: number;
		deliveryAmountCents: number;
	},
) {
	const legacy = {
		amountCents: data.amountCents,
		companyId: data.companyId,
		merchantAmountCents: data.itemsAmountCents + data.deliveryAmountCents,
		method: data.method,
		orderId: data.orderId,
		platformFeeCents: data.amountCents - data.itemsAmountCents - data.deliveryAmountCents,
	};
	return [
		hash(legacy),
		hash({
			...legacy,
			deliveryAmountCents: data.deliveryAmountCents,
			itemsAmountCents: data.itemsAmountCents,
		}),
	];
}
export async function recoverPaymentAttempt(
	db: PrismaInstance,
	client: SimpayClient,
	context: PayingCustomerContext,
	attemptId: string,
) {
	if (!context.merchant) throw new DomainError(PaymentErrors.PAYMENT_PROCESSING);
	const result = await client.getPaymentAttempt(context.merchant, attemptId).catch(error => {
		throw new DomainError(PaymentErrors.PAYMENT_PROCESSING, paymentProviderErrorDescription(error));
	});
	if (
		!result?.transactionId ||
		(!result.paymentId && !isApprovedSimpayStatus(result.status) && !isFailedSimpayStatus(result.status))
	)
		throw new DomainError(PaymentErrors.PAYMENT_PROCESSING);
	const reference = result.paymentId ?? result.transactionId;
	const attempt = await db.paymentAttempt.findUniqueOrThrow({ where: { id: attemptId } });
	// SimIntPay's buyer total is the reference; `amountCents` was the total only under the retired allocation contract.
	const providerTotal = result.totalAmountCents ?? result.amountCents;
	if (
		attempt.companyId !== context.companyId ||
		attempt.orderId !== context.order.id ||
		attempt.amountCents !== providerTotal
	)
		throw new DomainError(PaymentErrors.PAYMENT_PROCESSING);
	const method = attempt.method;
	const current = await db.payment.findUnique({ where: { orderId: context.order.id } });
	if (current?.status === "confirmed" && current.simpayPaymentId !== reference)
		throw new DomainError(PaymentErrors.PAYMENT_ALREADY_CONFIRMED);
	const payment = await db.payment.upsert({
		create: {
			amount: providerTotal,
			method,
			orderId: context.order.id,
			...chargeAmounts(result),
			pixContent: result.pixContent,
			pixQrcode: result.qrCode,
			simpayPaymentId: reference,
		},
		update: {
			amount: providerTotal,
			method,
			...chargeAmounts(result),
			pixContent: result.pixContent,
			pixQrcode: result.qrCode,
			simpayPaymentId: reference,
		},
		where: { orderId: context.order.id },
	});
	await db.payment.updateMany({
		data: { status: "pending" },
		where: { id: payment.id, simpayPaymentId: reference, status: "failed" },
	});
	await db.paymentAttempt.update({
		data: { providerPaymentId: reference, providerTransactionId: result.transactionId, state: "pending" },
		where: { id: attemptId },
	});
	const applied = await new ApplySimpayPaymentStatus(db).execute(
		reference,
		result.status,
		context.companyId,
		result.coproductionCents,
		result.simintpayFeeCents,
	);
	if (applied.status !== "pending")
		await db.paymentAttempt.update({
			data: { state: applied.status === "confirmed" ? "confirmed" : "failed" },
			where: { id: attemptId },
		});
	return { payment, status: applied.status };
}
/** Cancels the order's unpaid PIX at SimIntPay so the buyer can pay another way. */
export async function cancelPendingPix(
	db: PrismaInstance,
	client: SimpayClient,
	context: PayingCustomerContext,
) {
	const attempt = await db.paymentAttempt.findFirst({
		where: { orderId: context.order.id, state: { in: active } },
	});
	if (attempt?.method !== "pix") return;
	// Resolves what happened to the charge first: it may have been paid or refused already.
	const { payment, status } = await recoverPaymentAttempt(db, client, context, attempt.id);
	if (status === "confirmed") throw new DomainError(PaymentErrors.PAYMENT_ALREADY_CONFIRMED);
	const reference = payment.simpayPaymentId;
	if (status !== "pending" || !context.merchant || !reference) return;
	const canceled = await client.cancelPayment(context.merchant, reference).catch(error => {
		throw new DomainError(PaymentErrors.PAYMENT_PROCESSING, paymentProviderErrorDescription(error));
	});
	const apply = new ApplySimpayPaymentStatus(db);
	if (isApprovedSimpayStatus(canceled.status)) {
		const remote = await client.getPaymentStatus(reference, context.merchant);
		await apply.execute(
			reference,
			remote.status,
			context.companyId,
			remote.coproductionCents,
			remote.sellerFeeCents,
			remote,
		);
		await db.paymentAttempt.update({ data: { state: "confirmed" }, where: { id: attempt.id } });
		throw new DomainError(PaymentErrors.PAYMENT_ALREADY_CONFIRMED);
	}
	if (!isFailedSimpayStatus(canceled.status)) throw new DomainError(PaymentErrors.PAYMENT_PROCESSING);
	await apply.execute(reference, canceled.status, context.companyId);
	await db.paymentAttempt.update({ data: { state: "failed" }, where: { id: attempt.id } });
}
export async function recordAttemptResponse(
	db: PrismaInstance,
	id: string,
	response: { paymentId?: string; id?: string; transactionId?: string; status?: string },
) {
	await db.paymentAttempt.update({
		data: {
			providerPaymentId: response.paymentId ?? response.id,
			providerTransactionId: response.transactionId,
			state: isFailedSimpayStatus(response.status) ? "failed" : "pending",
		},
		where: { id },
	});
}

/** Amounts SimIntPay settled for a charge, persisted so reports read its net instead of re-deriving it. */
export function chargeAmounts(result: SimpayChargeAmounts) {
	return {
		...(result.netAmountCents != null ? { netAmountCents: result.netAmountCents } : {}),
		...(result.totalAmountCents != null ? { totalAmountCents: result.totalAmountCents } : {}),
	};
}

/**
 * SimIntPay refused the charge because its price moved since the order was quoted (409 QUOTE_CHANGED). Re-quotes the
 * same base, stores the new total on the order and asks the buyer to confirm it before paying again.
 */
export async function repriceOrderAfterQuoteChange(
	db: PrismaInstance,
	context: PayingCustomerContext,
	attemptId: string,
	method: "CREDIT_CARD" | "PIX",
): Promise<never> {
	await db.paymentAttempt.update({ data: { state: "failed" }, where: { id: attemptId } });
	if (!context.merchant) throw new DomainError(PaymentErrors.PAYMENT_PROCESSING);
	const base = orderChargeBase(context.order);
	const quote = await quoteOrderCharge({
		company: context.merchant,
		deliveryAmountCents: base.deliveryAmountCents,
		items: (context.order.items ?? []).map(item => ({
			key: item.id,
			quantity: item.quantity,
			unitPrice: item.unitPrice,
		})),
		itemsAmountCents: base.itemsAmountCents,
		paymentMethod: method,
	}).catch(error => {
		throw new DomainError(
			PaymentErrors.PAYMENT_PROCESSING,
			error instanceof Error ? error.message : undefined,
		);
	});
	await db.order.update({
		data: {
			buyerFeeRevision: quote.additiveRevision,
			buyerFeeTotalCents: quote.additiveFeeCents,
			total: quote.totalAmountCents,
		},
		where: { id: context.order.id },
	});
	throw new DomainError(
		PaymentErrors.PRICE_CHANGED,
		`O valor do pedido mudou para R$ ${(quote.totalAmountCents / 100).toFixed(2).replace(".", ",")}. Confirme para pagar.`,
	);
}
