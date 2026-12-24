import { isApprovedSimpayStatus, isFailedSimpayStatus, simpayIntegrationKey, type SimpayClient, type SimpayPaymentStatus } from "@/shared/infra/simpay";
import type { PrismaInstance } from "@/shared/infra/sql";
import { DomainError } from "@/shared/errors";
import { PaymentErrors } from "../errors";
import { ApplySimpayPaymentStatus } from "./ApplySimpayPaymentStatus";
import { recoverPaymentAttempt } from "./payment-attempts";
import type { PayingCustomerContext } from "./resolvePayingCustomer";

/**
 * Frees an order held by an unpaid PIX so the buyer can change the payment method. The charge cannot be cancelled at
 * SimIntPay, so the attempt stays `superseded` and still confirms the order if the buyer pays it later.
 */
export async function supersedePendingPix(db: PrismaInstance, client: SimpayClient, context: PayingCustomerContext) {
	const active = await db.paymentAttempt.findFirst({ where: { orderId: context.order.id, state: { in: ["preparing", "submitting", "pending"] } } });
	if (active?.method !== "pix") return;
	// Asks the provider first: a PIX already paid confirms the order instead of being replaced.
	const { status } = await recoverPaymentAttempt(db, client, context, active.id);
	if (status === "confirmed") throw new DomainError(PaymentErrors.PAYMENT_ALREADY_CONFIRMED);
	if (status === "pending") await db.paymentAttempt.update({ where: { id: active.id }, data: { state: "superseded" } });
}

/** Applies the provider status of a PIX the buyer had already replaced with another payment method. */
export async function settleSupersededPix(
	db: PrismaInstance,
	attempt: { amountCents: number; id: string; orderId: string },
	reference: string,
	remote: Omit<SimpayPaymentStatus, "paymentId">,
) {
	if (isFailedSimpayStatus(remote.status)) {
		await new ApplySimpayPaymentStatus(db).execute(reference, remote.status);
		await db.paymentAttempt.update({ where: { id: attempt.id }, data: { state: "failed" } });
		return;
	}
	if (!isApprovedSimpayStatus(remote.status)) return;
	const payment = await db.payment.findUnique({ where: { orderId: attempt.orderId } });
	if (!payment) return;
	if (payment.status === "confirmed") {
		if (payment.simpayPaymentId !== reference) console.error(`Order ${attempt.orderId} paid twice: superseded PIX ${reference} approved after ${payment.simpayPaymentId}; refund required`);
	} else {
		await db.payment.update({ where: { id: payment.id }, data: { amount: attempt.amountCents, method: "pix", pixContent: null, pixQrcode: null, simpayPaymentId: reference, status: "pending" } });
		await new ApplySimpayPaymentStatus(db).execute(reference, remote.status, undefined, remote.coproductionCents, remote.sellerFeeCents, remote);
	}
	await db.paymentAttempt.update({ where: { id: attempt.id }, data: { state: "confirmed" } });
}

/** Polls replaced PIX charges of unpaid orders, covering a lost webhook. */
export async function reconcileSupersededPix(db: PrismaInstance, client: SimpayClient, company: { id: string; slug: string }) {
	// A PIX is only payable for a short while, so old replaced charges are left to the webhook.
	const replaced = await db.paymentAttempt.findMany({ where: { companyId: company.id, state: "superseded", createdAt: { gte: new Date(Date.now() - 48 * 3_600_000) } } });
	if (!replaced.length) return;
	const orders = await db.order.findMany({ where: { id: { in: replaced.map(attempt => attempt.orderId) }, status: "awaiting_payment" }, select: { id: true } });
	const unpaid = new Set(orders.map(order => order.id));
	const attempts = replaced.filter(attempt => unpaid.has(attempt.orderId));
	const merchant = { externalMerchantId: company.id, integrationKey: simpayIntegrationKey(company.slug) };
	for (const attempt of attempts) {
		const reference = attempt.providerPaymentId;
		if (!reference) continue;
		try {
			await settleSupersededPix(db, attempt, reference, await client.getPaymentStatus(reference, merchant));
		} catch (error) {
			console.error(`Failed to reconcile superseded PIX ${reference} (order ${attempt.orderId})`, error);
		}
	}
}
