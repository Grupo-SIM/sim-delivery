import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import { paymentProviderErrorDescription } from "@/shared/infra/paymentProviderError";
import { simpayIntegrationKey, type SimpayClient } from "@/shared/infra/simpay";
import type { RefundMethod, RefundPaymentBody, RefundReturn } from "../dtos";
import { PaymentErrors } from "../errors";

/**
 * Registers a refund against an order's payment, reversing the cashback/loyalty accrued
 * for it and — for a full refund — the amounts the customer redeemed at checkout.
 * `method: "gateway"` returns the money through SimIntPay first; when that fails the
 * attempt is recorded as `failed` and `REFUND_FAILED` is thrown, so callers never carry
 * on as if the customer had been refunded.
 */
export class RefundPayment {
	constructor(
		private readonly prisma: PrismaInstance,
		private readonly simpay: SimpayClient,
	) {}

	async execute(
		companyId: string | null,
		orderId: string,
		data: RefundPaymentBody,
		userId?: string,
	): Promise<RefundReturn> {
		const order = await this.prisma.order.findFirst({
			include: { company: { select: { slug: true } }, payment: true },
			where: { ...(companyId ? { companyId } : {}), id: orderId },
		});
		if (!order) throw new DomainError(PaymentErrors.ORDER_NOT_FOUND);
		const payment = order.payment;
		if (!payment || payment.status === "pending" || payment.status === "failed")
			throw new DomainError(PaymentErrors.PAYMENT_NOT_REFUNDABLE);

		const remaining = payment.amount - payment.refundedAmount;
		const amount = data.amount ?? remaining;
		if (amount <= 0 || amount > remaining) throw new DomainError(PaymentErrors.REFUND_EXCEEDS_PAYMENT);

		const method = data.method as RefundMethod;
		let externalId: string | null = null;
		if (method === "gateway") {
			if (!payment.simpayPaymentId) throw new DomainError(PaymentErrors.PAYMENT_NOT_REFUNDABLE);
			try {
				const result = await this.simpay.refundPayment(
					{ externalMerchantId: order.companyId, integrationKey: simpayIntegrationKey(order.company.slug) },
					payment.simpayPaymentId,
					{ amountCents: amount, reason: data.reason },
				);
				externalId = result.externalId;
			} catch (error) {
				console.error(`Failed to refund payment ${payment.id} (order ${order.id})`, error);
				await this.prisma.refund.create({
					data: {
						amount,
						companyId: order.companyId,
						method,
						orderId: order.id,
						paymentId: payment.id,
						reason: data.reason ?? null,
						status: "failed",
						userId: userId ?? null,
					},
				});
				throw new DomainError(PaymentErrors.REFUND_FAILED, paymentProviderErrorDescription(error));
			}
		}

		const isFullRefund = amount === remaining;

		const refund = await this.prisma.$transaction(async tx => {
			const refundedAmount = payment.refundedAmount + amount;
			// A simultaneous refund of the same payment loses here instead of being counted twice.
			const claimed = await tx.payment.updateMany({
				data: {
					refundedAmount,
					refundedAt: new Date(),
					status: refundedAmount >= payment.amount ? "refunded" : "partially_refunded",
				},
				where: { id: payment.id, refundedAmount: payment.refundedAmount },
			});
			if (claimed.count === 0) throw new DomainError(PaymentErrors.PAYMENT_NOT_REFUNDABLE);
			const created = await tx.refund.create({
				data: {
					amount,
					companyId: order.companyId,
					externalId,
					method,
					orderId: order.id,
					paymentId: payment.id,
					reason: data.reason ?? null,
					status: "completed",
					userId: userId ?? null,
				},
			});

			await tx.order.update({
				data: { refundedCents: { increment: amount } },
				where: { id: order.id },
			});

			if (isFullRefund) {
				const accrual = await tx.cashbackLedger.aggregate({
					_sum: { amount: true },
					where: { orderId: order.id, type: "accrual" },
				});
				if (accrual._sum.amount)
					await tx.cashbackLedger.create({
						data: {
							amount: -accrual._sum.amount,
							customerId: order.customerId,
							orderId: order.id,
							type: "reversal",
						},
					});

				const earned = await tx.loyaltyLedger.aggregate({
					_sum: { amount: true },
					where: { orderId: order.id, type: "earn" },
				});
				if (earned._sum.amount)
					await tx.loyaltyLedger.create({
						data: {
							amount: -earned._sum.amount,
							customerId: order.customerId,
							orderId: order.id,
							type: "reversal",
						},
					});

				if (order.cashbackCentsRedeemed > 0)
					await tx.cashbackLedger.create({
						data: {
							amount: order.cashbackCentsRedeemed,
							customerId: order.customerId,
							orderId: order.id,
							type: "reversal",
						},
					});
				if (order.loyaltyPointsRedeemed > 0)
					await tx.loyaltyLedger.create({
						data: {
							amount: order.loyaltyPointsRedeemed,
							customerId: order.customerId,
							orderId: order.id,
							type: "reversal",
						},
					});
			}

			return created;
		});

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
}
