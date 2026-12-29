import { isValidCpf } from "@/shared/cpf";
import { DomainError } from "@/shared/errors";
import {
	isFinancialContractError,
	PaymentProviderError,
	paymentProviderErrorDescription,
	quoteChangedTotal,
} from "@/shared/infra/paymentProviderError";
import type { CanonicalCardToken } from "@/shared/infra/simpay";
import { isApprovedSimpayStatus, isFailedSimpayStatus, type SimpayClient } from "@/shared/infra/simpay";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { CardPaymentReturn, CreateCardPaymentBody } from "../dtos";
import { PaymentErrors } from "../errors";
import { ConfirmPayment } from "./ConfirmPayment";
import {
	attemptCharge,
	cancelPendingPix,
	chargeAmounts,
	recordAttemptResponse,
	recoverPaymentAttempt,
	repriceOrderAfterQuoteChange,
	startPaymentAttempt,
} from "./payment-attempts";
import { buildPaymentDescription, resolvePayingCustomer } from "./resolvePayingCustomer";

export class CreateCardPayment {
	constructor(
		private readonly prisma: PrismaInstance,
		private readonly simpay: SimpayClient,
	) {}

	async execute(userId: string, data: CreateCardPaymentBody): Promise<CardPaymentReturn> {
		const context = await resolvePayingCustomer(this.prisma, userId, {
			cpf: data.holderCpf ?? data.cpf,
			orderId: data.orderId,
			slug: data.slug,
		});
		const { customer, merchant, order, user } = context;

		const existingPayment = await this.prisma.payment.findUnique({ where: { orderId: order.id } });
		if (existingPayment?.status === "confirmed")
			throw new DomainError(PaymentErrors.PAYMENT_ALREADY_CONFIRMED);
		await cancelPendingPix(this.prisma, this.simpay, context);
		const { attempt, created } = await startPaymentAttempt(this.prisma, context, "credit_card");
		if (!created) {
			const recovered = await recoverPaymentAttempt(this.prisma, this.simpay, context, attempt.id);
			return { status: recovered.status, token: recovered.payment.token };
		}
		if (
			data.replaceSavedCardId &&
			(!data.card ||
				!data.saveCard ||
				!(await this.prisma.savedCard.findFirst({
					where: { customerId: customer.id, id: data.replaceSavedCardId },
				})))
		) {
			await this.prisma.paymentAttempt.update({ data: { state: "failed" }, where: { id: attempt.id } });
			throw new DomainError(PaymentErrors.SAVED_CARD_NOT_FOUND);
		}
		let bin = "";
		let cardToken: string;
		let brand = "unknown";
		let holderName = user.name ?? "";
		let holderDocument = (data.holderCpf ?? data.cpf)?.replace(/\D/g, "") ?? null;
		let tokenizedForSave: CanonicalCardToken | null = null;
		let savedCardToBackfillId: string | null = null;

		try {
			if (data.savedCardId) {
				const savedCard = await this.prisma.savedCard.findFirst({
					where: { customerId: customer.id, id: data.savedCardId },
				});
				if (!savedCard) throw new DomainError(PaymentErrors.SAVED_CARD_NOT_FOUND);

				if (!savedCard.bin || !/^\d{6,8}$/.test(savedCard.bin))
					throw new DomainError(PaymentErrors.SAVED_CARD_REAUTH_REQUIRED);
				bin = savedCard.bin;
				cardToken = savedCard.cardToken;
				brand = savedCard.brand;
				holderName = savedCard.holderName;
				holderDocument = savedCard.holderDocument ?? holderDocument;
				if (!savedCard.holderDocument) savedCardToBackfillId = savedCard.id;
			} else if (data.card) {
				if (!holderDocument) throw new DomainError(PaymentErrors.DOCUMENT_REQUIRED);
				let tokenized: CanonicalCardToken;
				try {
					const domId = await this.createCustomer(context, holderDocument);
					tokenized = await this.simpay.tokenizeCard(merchant!, domId, {
						cvv: data.card.cvv,
						expMonth: data.card.expMonth,
						expYear: data.card.expYear,
						holderDocument,
						holderName: data.card.holderName,
						number: data.card.number.replace(/\D/g, ""),
					});
				} catch (error) {
					if (error instanceof PaymentProviderError) {
						throw new DomainError(PaymentErrors.CARD_TOKENIZATION_FAILED, error.message);
					}
					throw error;
				}

				bin = tokenized.bin;
				cardToken = tokenized.token;
				brand = tokenized.brand;
				holderName = tokenized.holderName;
				if (data.saveCard) tokenizedForSave = tokenized;
			} else {
				throw new DomainError(PaymentErrors.CARD_REQUIRED);
			}
			if (!holderDocument) throw new DomainError(PaymentErrors.DOCUMENT_REQUIRED);
			if (!isValidCpf(holderDocument)) throw new DomainError(PaymentErrors.INVALID_DOCUMENT);
		} catch (error) {
			await this.prisma.paymentAttempt.update({ data: { state: "failed" }, where: { id: attempt.id } });
			throw error;
		}
		const existing = await this.prisma.payment.findUnique({ where: { orderId: order.id } });
		if (existing?.status === "confirmed") throw new DomainError(PaymentErrors.PAYMENT_ALREADY_CONFIRMED);

		const phone = (customer.phone ?? user.phoneNumber ?? "").replace(/\D/g, "");

		await this.prisma.paymentAttempt.update({ data: { state: "submitting" }, where: { id: attempt.id } });
		let simpayPaymentId: string | null = null;
		let gatewayStatus = "";
		let settled: ReturnType<typeof chargeAmounts> & { coproductionCents?: number; sellerFeeCents?: number } =
			{};
		try {
			const result = await this.simpay.createCardPayment(
				{
					bin,
					brand,
					idempotencyKey: attempt.id,
					...attemptCharge(attempt, order.items),
					description: buildPaymentDescription(order),
					document: holderDocument,
					document_type: holderDocument.length === 11 ? "CPF" : "CNPJ",
					email: user.email,
					holder_name: holderName,
					installments: 1,
					merchantDocument: order.cnpj,
					mobile_phone: phone || undefined,
					name: user.name ?? "",
					token: cardToken,
				},
				merchant,
			);
			await recordAttemptResponse(this.prisma, attempt.id, result);
			simpayPaymentId = result.paymentId ?? result.id ?? null;
			gatewayStatus = result.status;
			settled = {
				...chargeAmounts(result),
				coproductionCents: result.coproductionCents,
				sellerFeeCents: result.sellerFeeCents,
			};
		} catch (error) {
			if (quoteChangedTotal(error) != null)
				return repriceOrderAfterQuoteChange(this.prisma, context, attempt.id, "CREDIT_CARD");
			if (isFinancialContractError(error)) {
				await this.prisma.paymentAttempt.update({ data: { state: "failed" }, where: { id: attempt.id } });
				throw new DomainError(PaymentErrors.PAYMENT_PROCESSING, error.message);
			}
			if (error instanceof PaymentProviderError && [400, 422].includes(error.status ?? 0)) {
				await this.prisma.paymentAttempt.update({ data: { state: "failed" }, where: { id: attempt.id } });
				throw new DomainError(PaymentErrors.CARD_DECLINED, paymentProviderErrorDescription(error));
			}
			throw new DomainError(PaymentErrors.PAYMENT_PROCESSING, paymentProviderErrorDescription(error));
		}
		if (isFailedSimpayStatus(gatewayStatus)) {
			throw new DomainError(PaymentErrors.CARD_DECLINED);
		}

		const payment = existing
			? await this.prisma.payment.update({
					data: {
						amount: settled.totalAmountCents ?? order.total,
						...settled,
						method: "credit_card",
						pixContent: null,
						pixQrcode: null,
						simpayPaymentId,
						status: "pending",
					},
					where: { id: existing.id },
				})
			: await this.prisma.payment.create({
					data: {
						amount: settled.totalAmountCents ?? order.total,
						...settled,
						method: "credit_card",
						orderId: order.id,
						simpayPaymentId,
					},
				});

		// The card is already charged: a failure saving it must never leave the charge without a local payment.
		try {
			if (tokenizedForSave) {
				const existingCards = await this.prisma.savedCard.count({ where: { customerId: customer.id } });
				const savedData = {
					bin: tokenizedForSave.bin,
					brand: tokenizedForSave.brand,
					cardToken: tokenizedForSave.token,
					customerId: customer.id,
					expiryMonth: tokenizedForSave.expiryMonth,
					expiryYear: tokenizedForSave.expiryYear,
					holderDocument,
					holderName: tokenizedForSave.holderName,
					isDefault: existingCards === 0,
					last4: tokenizedForSave.last4,
					nickname: data.cardNickname?.trim() || null,
				};
				if (data.replaceSavedCardId) {
					const previous = await this.prisma.savedCard.findFirst({
						where: { customerId: customer.id, id: data.replaceSavedCardId },
					});
					if (!previous) throw new DomainError(PaymentErrors.SAVED_CARD_NOT_FOUND);
					await this.prisma.savedCard.update({
						data: { ...savedData, isDefault: previous.isDefault },
						where: { id: previous.id },
					});
				} else await this.prisma.savedCard.create({ data: savedData });
			}
			if (savedCardToBackfillId) {
				await this.prisma.savedCard.update({
					data: { holderDocument },
					where: { id: savedCardToBackfillId },
				});
			}
		} catch (error) {
			console.error(`Failed to save card after charging order ${order.id}`, error);
		}

		// Simintpay accepts the request before the acquirer settles it. HTTP success and
		// PENDING must not release the order; only an explicit approval may do that.
		if (isApprovedSimpayStatus(gatewayStatus)) {
			await new ConfirmPayment(this.prisma).execute(payment.token);
			await this.prisma.paymentAttempt.update({ data: { state: "confirmed" }, where: { id: attempt.id } });
			return { status: "confirmed", token: payment.token };
		}

		return { status: "pending", token: payment.token };
	}

	private async createCustomer(context: Awaited<ReturnType<typeof resolvePayingCustomer>>, document: string) {
		if (!context.merchant) throw new DomainError(PaymentErrors.CARD_TOKENIZATION_FAILED);
		const { id } = await this.simpay.createCustomer(context.merchant, {
			document,
			email: context.user.email,
			externalCustomerId: context.customer.id,
			name: context.user.name ?? "",
			phone: (context.customer.phone ?? context.user.phoneNumber ?? "").replace(/\D/g, "") || undefined,
		});
		return id;
	}
}
