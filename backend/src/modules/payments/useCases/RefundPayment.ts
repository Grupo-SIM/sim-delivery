import { DomainError } from "@/shared/errors";
import { PaymentProviderError, paymentProviderErrorDescription } from "@/shared/infra/paymentProviderError";
import { type SimpayClient, simpayIntegrationKey } from "@/shared/infra/simpay";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { RefundMethod, RefundPaymentBody, RefundReturn } from "../dtos";
import { PaymentErrors } from "../errors";

type Transaction = Parameters<Parameters<PrismaInstance["$transaction"]>[0]>[0];

interface RefundedOrder {
	cashbackCentsRedeemed: number;
	companyId: string;
	customerId: string;
	id: string;
	loyaltyPointsRedeemed: number;
}

/** Longer than a request to SimIntPay may take, so an older reservation has no request still running. */
const ABANDONED_MS = 2 * 60_000;
/** SimIntPay's answer when the acquirer gave no reason, which includes its timeouts: the money may have gone back. */
const UNEXPLAINED_REFUSAL = "A DOM recusou o estorno";

const formatCents = (cents: number) => `R$ ${(cents / 100).toFixed(2).replace(".", ",")}`;

/**
 * Registers a refund against an order's payment, reversing the cashback/loyalty accrued
 * for it and — once everything is refunded — the amounts the customer redeemed at checkout.
 *
 * `method: "gateway"` returns the money through SimIntPay, which takes no idempotency key. So the amount is
 * reserved first, by a `pending` refund that no other one can use, and no transaction is open during the request:
 * - refused: the refund becomes `failed` and the amount is free again;
 * - unknown outcome (timeout, crash): it stays `pending`. Asking again after `ABANDONED_MS` resumes it only when it
 *   completes the refund of the whole charge, which SimIntPay answers without refunding twice. Any other one has to
 *   be checked at SimIntPay, because repeating it could return the money again.
 *
 * Without a completed refund `REFUND_FAILED` is thrown, so callers never carry on as if the customer had been refunded.
 */
export class RefundPayment {
	constructor(
		private readonly prisma: PrismaInstance,
		private readonly simpay: SimpayClient,
	) {}

	/** `unitIds` leaves only the orders of those units within reach. */
	async execute(
		companyId: string | null,
		orderId: string,
		data: RefundPaymentBody,
		userId?: string,
		unitIds?: string[],
	): Promise<RefundReturn> {
		const order = await this.prisma.order.findFirst({
			include: {
				company: { select: { slug: true } },
				payment: { select: { id: true, simpayPaymentId: true } },
			},
			where: {
				...(companyId ? { companyId } : {}),
				...(unitIds ? { unitId: { in: unitIds } } : {}),
				id: orderId,
			},
		});
		if (!order) throw new DomainError(PaymentErrors.ORDER_NOT_FOUND);
		const { payment } = order;
		if (!payment) throw new DomainError(PaymentErrors.PAYMENT_NOT_REFUNDABLE);

		if (data.method !== "gateway")
			return this.prisma.$transaction(async tx => {
				const { refund } = await this.reserve(tx, order, payment.id, data, userId);
				return this.complete(tx, order, refund, null);
			});

		const chargeId = payment.simpayPaymentId;
		if (!chargeId) throw new DomainError(PaymentErrors.PAYMENT_NOT_REFUNDABLE);
		const { refund, resumed } = await this.prisma.$transaction(tx =>
			this.reserve(tx, order, payment.id, data, userId),
		);
		let externalId: string;
		try {
			({ externalId } = await this.simpay.refundPayment(
				{ externalMerchantId: order.companyId, integrationKey: simpayIntegrationKey(order.company.slug) },
				chargeId,
				{ amountCents: refund.amount, reason: data.reason },
			));
		} catch (error) {
			console.error(`Failed to refund payment ${payment.id} (order ${order.id}, refund ${refund.id})`, error);
			const description = paymentProviderErrorDescription(error);
			if (!wasRefused(error, resumed))
				throw new DomainError(
					PaymentErrors.REFUND_FAILED,
					[description, unansweredMessage(refund.amount)].filter(Boolean).join(". "),
				);
			await this.prisma.refund.updateMany({
				data: { status: "failed" },
				where: { id: refund.id, status: "pending" },
			});
			throw new DomainError(PaymentErrors.REFUND_FAILED, description);
		}
		return this.prisma.$transaction(tx => this.complete(tx, order, refund, externalId));
	}

	/** Creates the `pending` refund, or takes over an abandoned one that is safe to ask again. */
	private async reserve(
		tx: Transaction,
		order: RefundedOrder,
		paymentId: string,
		data: RefundPaymentBody,
		userId?: string,
	) {
		const payment = await lockPayment(tx, paymentId);
		if (payment.status === "pending" || payment.status === "failed")
			throw new DomainError(PaymentErrors.PAYMENT_NOT_REFUNDABLE);
		const refunds = await tx.refund.findMany({
			where: { method: "gateway", paymentId, status: { in: ["completed", "pending"] } },
		});
		const total = (status: string) =>
			refunds.reduce((sum, refund) => sum + (refund.status === status ? refund.amount : 0), 0);

		const abandonedBefore = Date.now() - ABANDONED_MS;
		const resumable = refunds.find(
			refund =>
				data.method === "gateway" &&
				refund.status === "pending" &&
				refund.updatedAt.getTime() < abandonedBefore &&
				refund.amount + total("completed") === payment.amount &&
				(data.amount ?? refund.amount) === refund.amount,
		);
		if (resumable) {
			await tx.refund.update({ data: { updatedAt: new Date() }, where: { id: resumable.id } });
			return { refund: resumable, resumed: true };
		}

		const reserved = total("pending");
		const remaining = payment.amount - payment.refundedAmount - reserved;
		const amount = data.amount ?? remaining;
		if (amount <= 0 || amount > remaining) {
			if (reserved > 0) throw new DomainError(PaymentErrors.REFUND_FAILED, unansweredMessage(reserved));
			throw new DomainError(PaymentErrors.REFUND_EXCEEDS_PAYMENT);
		}
		const refund = await tx.refund.create({
			data: {
				amount,
				companyId: order.companyId,
				method: data.method,
				orderId: order.id,
				paymentId,
				reason: data.reason ?? null,
				status: "pending",
				userId: userId ?? null,
			},
		});
		return { refund, resumed: false };
	}

	/** Counts the refund once, even when a resumed request and the original one are both answered. */
	private async complete(
		tx: Transaction,
		order: RefundedOrder,
		{ amount, id, paymentId }: { amount: number; id: string; paymentId: string },
		externalId: string | null,
	): Promise<RefundReturn> {
		const payment = await lockPayment(tx, paymentId);
		const { count } = await tx.refund.updateMany({
			data: { externalId, status: "completed" },
			where: { id, status: { not: "completed" } },
		});
		if (count > 0) {
			const refundedAmount = payment.refundedAmount + amount;
			const isFullRefund = refundedAmount >= payment.amount;
			await tx.payment.update({
				data: {
					refundedAmount,
					refundedAt: new Date(),
					status: isFullRefund ? "refunded" : "partially_refunded",
				},
				where: { id: paymentId },
			});
			await tx.order.update({ data: { refundedCents: { increment: amount } }, where: { id: order.id } });
			if (isFullRefund) await this.reverseRewards(tx, order);
		}
		const refund = await tx.refund.findUniqueOrThrow({ where: { id } });
		return {
			amount: refund.amount,
			createdAt: refund.createdAt.toISOString(),
			externalId: refund.externalId,
			id: refund.id,
			method: refund.method as RefundMethod,
			reason: refund.reason,
			status: refund.status,
		};
	}

	/** Takes back what the order earned and returns what the customer redeemed in it. */
	private async reverseRewards(tx: Transaction, order: RefundedOrder) {
		const entry = { customerId: order.customerId, orderId: order.id, type: "reversal" };
		const [accrued, earned] = [
			await tx.cashbackLedger.aggregate({
				_sum: { amount: true },
				where: { orderId: order.id, type: "accrual" },
			}),
			await tx.loyaltyLedger.aggregate({
				_sum: { amount: true },
				where: { orderId: order.id, type: "earn" },
			}),
		];
		const reversals = (total: number | null, redeemed: number) =>
			[-(total ?? 0), redeemed].filter(amount => amount !== 0).map(amount => ({ ...entry, amount }));
		await tx.cashbackLedger.createMany({
			data: reversals(accrued._sum.amount, order.cashbackCentsRedeemed),
		});
		await tx.loyaltyLedger.createMany({ data: reversals(earned._sum.amount, order.loyaltyPointsRedeemed) });
	}
}

/** Refunds of the same payment wait for each other, so each one sees what the others reserved. */
async function lockPayment(tx: Transaction, id: string) {
	await tx.$executeRaw`SELECT 1 FROM "payment" WHERE "id" = ${id} FOR UPDATE`;
	return tx.payment.findUniqueOrThrow({ where: { id } });
}

/** Whether SimIntPay certainly did not return the money. */
function wasRefused(error: unknown, resumed: boolean) {
	if (!(error instanceof PaymentProviderError) || error.message === UNEXPLAINED_REFUSAL) return false;
	// SimIntPay asks the acquirer whether the charge was refunded and only then refunds, answering 400 when that is
	// refused. Any other refusal comes before the question and says nothing about the first request.
	if (resumed) return error.status === 400;
	return error.status !== undefined && error.status >= 400 && error.status < 500 && error.status !== 408;
}

function unansweredMessage(cents: number) {
	return `Um estorno de ${formatCents(cents)} ainda não teve resposta da SimIntPay. Aguarde 2 minutos e tente de novo pela SimIntPay; se continuar, confira lá antes de devolver o valor de outra forma.`;
}
