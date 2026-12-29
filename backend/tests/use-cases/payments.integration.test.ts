import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { createHash, createHmac } from "node:crypto";
import type { CreateCardPaymentBody } from "../../src/modules/payments/dtos";
import { paymentStatusEvents } from "../../src/modules/payments/infra/PaymentStatusEvents";
import { ApplySimpayPaymentStatus } from "../../src/modules/payments/useCases/ApplySimpayPaymentStatus";
import { ConfirmPayment } from "../../src/modules/payments/useCases/ConfirmPayment";
import { CreateCardPayment } from "../../src/modules/payments/useCases/CreateCardPayment";
import { CreatePixPayment } from "../../src/modules/payments/useCases/CreatePixPayment";
import {
	drainCanonicalWebhooks,
	receiveCanonicalWebhook,
} from "../../src/modules/payments/useCases/canonical-webhooks";
import { DeleteSavedCard } from "../../src/modules/payments/useCases/DeleteSavedCard";
import { GetPaymentStatus } from "../../src/modules/payments/useCases/GetPaymentStatus";
import { ListSavedCards } from "../../src/modules/payments/useCases/ListSavedCards";
import { startPaymentAttempt } from "../../src/modules/payments/useCases/payment-attempts";
import {
	ReconcilePendingPayments,
	startPendingPaymentReconciliation,
} from "../../src/modules/payments/useCases/ReconcilePendingPayments";
import { RefundPayment } from "../../src/modules/payments/useCases/RefundPayment";
import { resolvePayingCustomer } from "../../src/modules/payments/useCases/resolvePayingCustomer";
import { setChargeQuoteSource } from "../../src/modules/platformFees/chargeQuote";
import { PaymentProviderError } from "../../src/shared/infra/paymentProviderError";
import type { SimpayClient } from "../../src/shared/infra/simpay";
import { encryptSimpaySecret } from "../../src/shared/infra/simpay-secrets";
import type { WhatsAppSender } from "../../src/shared/infra/whatsapp";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

const CPF = "52998224725";
const HOLDER_CPF = "11144477735";
const failing = (message: string) => ({ message });
const refusal = (status: number, message = "recusado", code?: string, data?: unknown) =>
	new PaymentProviderError("Simpay", message, status, code, data);

interface Charge {
	coproductionCents: number;
	key: string;
	merchant: string;
	method: "card" | "pix";
	netAmountCents: number;
	params: Record<string, unknown>;
	paymentId: string;
	status: string;
	totalAmountCents: number;
	transactionId: string;
}

/** SimIntPay's side: charges by idempotency key, whose status the tests change as the acquirer would. */
class FakeSimpay {
	readonly charges: Charge[] = [];
	readonly tokenized: Record<string, unknown>[] = [];
	readonly refunds: { amountCents: number; merchant: string; paymentId: string }[] = [];
	cardShares = { coproductionCents: 0, sellerFeeCents: 0 };
	cardStatus = "COMPLETED";
	pixAnswer: Record<string, unknown> = {};
	/** Thrown instead of charging. */
	refuses: unknown;
	/** Thrown after charging: the answer never arrives. */
	loses: unknown;
	offline = false;
	onCharge = async () => {};
	onTokenize = async () => {};

	get client() {
		return this as unknown as SimpayClient;
	}
	private async charge(
		method: Charge["method"],
		params: Record<string, unknown>,
		scope?: { externalMerchantId: string },
	) {
		if (this.refuses) throw this.refuses;
		const total = params.expectedTotalCents as number;
		const id = crypto.randomUUID();
		const charge: Charge = {
			coproductionCents: method === "card" ? this.cardShares.coproductionCents : 0,
			key: params.idempotencyKey as string,
			merchant: scope!.externalMerchantId,
			method,
			netAmountCents: total - 100,
			params,
			paymentId: `pay-${id}`,
			status: method === "pix" ? "PENDING" : this.cardStatus,
			totalAmountCents: total,
			transactionId: `tx-${id}`,
		};
		this.charges.push(charge);
		await this.onCharge();
		if (this.loses) throw this.loses;
		return charge;
	}
	private find(scope: { externalMerchantId: string }, match: (charge: Charge) => boolean) {
		if (this.offline) throw refusal(503, "fora do ar");
		const found = this.charges.find(row => row.merchant === scope.externalMerchantId && match(row));
		if (!found) throw refusal(404, "não encontrado");
		return found;
	}
	createPixPayment = async (params: Record<string, unknown>, scope?: { externalMerchantId: string }) => {
		const { paymentId, status, transactionId, netAmountCents, totalAmountCents } = await this.charge(
			"pix",
			params,
			scope,
		);
		return {
			netAmountCents,
			paymentId,
			pix_content: "copia-e-cola",
			pix_qrcode: "data:qr",
			status,
			totalAmountCents,
			transactionId,
			...this.pixAnswer,
		};
	};
	createCardPayment = async (params: Record<string, unknown>, scope?: { externalMerchantId: string }) => {
		const charge = await this.charge("card", params, scope);
		const { coproductionCents, netAmountCents, paymentId, status, totalAmountCents, transactionId } = charge;
		return {
			coproductionCents,
			netAmountCents,
			paymentId,
			sellerFeeCents: this.cardShares.sellerFeeCents,
			status,
			totalAmountCents,
			transactionId,
		};
	};
	getPaymentAttempt = async (scope: { externalMerchantId: string }, key: string) => ({
		...this.find(scope, row => row.key === key),
		amountCents: 0,
		pixContent: "copia-e-cola",
		qrCode: "data:qr",
	});
	getPaymentStatus = async (id: string, scope: { externalMerchantId: string }) => ({
		...this.find(scope, row => row.paymentId === id),
		sellerFeeCents: 30,
	});
	getPixStatusDirect = this.getPaymentStatus;
	cancelPayment = async (scope: { externalMerchantId: string }, id: string) => {
		const charge = this.find(scope, row => row.paymentId === id);
		if (charge.status === "PENDING") charge.status = "FAILED";
		return { status: charge.status };
	};
	createCustomer = async () => ({ id: "dom-customer" });
	tokenizeCard = async (_: unknown, customerId: string, card: { holderName: string; number: string }) => {
		this.tokenized.push(card);
		await this.onTokenize();
		return {
			bin: card.number.slice(0, 6),
			brand: "visa",
			customerId,
			expiryMonth: "12",
			expiryYear: "2030",
			holderName: card.holderName,
			last4: card.number.slice(-4),
			token: `token-${card.number.slice(-4)}`,
		};
	};
	refundPayment = async (
		scope: { externalMerchantId: string },
		paymentId: string,
		input: { amountCents: number },
	) => {
		this.refunds.push({ amountCents: input.amountCents, merchant: scope.externalMerchantId, paymentId });
		return { externalId: `refund-${this.refunds.length}` };
	};
}

let simpay: FakeSimpay;
let log: ReturnType<typeof spyOn>;
beforeEach(() => {
	simpay = new FakeSimpay();
	log = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => log.mockRestore());

let phones = 0;
function cpf(seed: number) {
	let digits = String(123_450_000 + seed);
	for (const length of [10, 11]) {
		const sum = [...digits].reduce((total, digit, index) => total + Number(digit) * (length - index), 0);
		digits += ((sum * 10) % 11) % 10;
	}
	return digits;
}
/** A store with a customer who can pay, and their order of R$ 50,00. */
async function sale(
	order: Parameters<typeof create.order>[1] = {},
	company?: Awaited<ReturnType<typeof create.company>>,
) {
	const owner = company ?? (await create.company({ loyaltyEnabled: true }));
	const unit = await create.unit(owner, { cashbackPercent: 10, loyaltyEnabled: true, loyaltyPointsRate: 5 });
	// Unique per company.
	const document = company ? cpf(++phones) : CPF;
	const phone = `55819${String(++phones).padStart(8, "0")}`;
	const customer = await create.customer(owner, { cpf: document, notificationEmail: false, phone });
	return shop(owner, unit, customer, await create.order({ customer, unit }, { subtotal: 5_000, ...order }));
}
function shop(
	company: Awaited<ReturnType<typeof create.company>>,
	unit: Awaited<ReturnType<typeof create.unit>>,
	customer: Awaited<ReturnType<typeof create.customer>>,
	order: Awaited<ReturnType<typeof create.order>>,
) {
	const body = { orderId: order.id, slug: company.slug };
	return {
		attempts: () =>
			prisma.paymentAttempt.findMany({ orderBy: { createdAt: "asc" }, where: { orderId: order.id } }),
		body,
		cards: () =>
			prisma.savedCard.findMany({ orderBy: { createdAt: "asc" }, where: { customerId: customer.id } }),
		company,
		customer,
		order,
		payByCard: (data: Partial<CreateCardPaymentBody> = {}, userId = customer.userId) =>
			new CreateCardPayment(prisma, simpay.client).execute(userId, {
				...body,
				card: newCard,
				holderCpf: HOLDER_CPF,
				...data,
			}),
		payByPix: (data: { cpf?: string } = {}, userId = customer.userId) =>
			new CreatePixPayment(prisma, simpay.client).execute(userId, { ...body, ...data }),
		payment: () => prisma.payment.findUnique({ where: { orderId: order.id } }),
		saved: () => prisma.order.findUniqueOrThrow({ include: { statusEvents: true }, where: { id: order.id } }),
		unit,
	};
}
type Sale = Awaited<ReturnType<typeof sale>>;
const newCard = {
	cvv: "123",
	expMonth: 12,
	expYear: 2030,
	holderName: "MARIA S",
	number: "4242 4242 4242 4242",
};
const savedCard = (
	customerId: string,
	data: Partial<Parameters<typeof prisma.savedCard.create>[0]["data"]> = {},
) =>
	prisma.savedCard.create({
		data: {
			bin: "424242",
			brand: "visa",
			cardToken: "saved-token",
			customerId,
			expiryMonth: "12",
			expiryYear: "2030",
			holderDocument: HOLDER_CPF,
			holderName: "MARIA S",
			last4: "4242",
			...data,
		} as never,
	});

describe("who may pay", () => {
	const resolve = (
		userId: string,
		data: Parameters<typeof resolvePayingCustomer>[2],
		options?: { requireDocument?: boolean },
	) => resolvePayingCustomer(prisma, userId, data, options);

	test("only the customer who ordered, in the company of the order", async () => {
		const mine = await sale();
		const neighbour = await sale({}, mine.company);
		const elsewhere = await sale();
		const { userId } = mine.customer;
		await expect(resolve(neighbour.customer.userId, mine.body)).rejects.toMatchObject(
			failing("UNAUTHORIZED_ORDER"),
		);
		await expect(resolve(userId, { ...mine.body, slug: elsewhere.company.slug })).rejects.toMatchObject(
			failing("UNAUTHORIZED_ORDER"),
		);
		await expect(resolve(userId, { ...mine.body, slug: "inexistente" })).rejects.toMatchObject(
			failing("UNAUTHORIZED_ORDER"),
		);
		await expect(resolve(userId, { ...mine.body, orderId: "inexistente" })).rejects.toMatchObject(
			failing("ORDER_NOT_FOUND"),
		);
		expect(await resolve(userId, mine.body)).toMatchObject({
			companyId: mine.company.id,
			document: CPF,
			merchant: {
				externalMerchantId: mine.company.id,
				integrationKey: `sim-delivery_${mine.company.slug}`,
				legalName: mine.company.name,
			},
			order: { cnpj: mine.company.cnpj, id: mine.order.id, total: 5_000 },
		});
	});

	test("an order is charged only while it awaits payment", async () => {
		for (const status of ["recebido", "cancelado", "falta_de_pagamento"]) {
			const { body, customer } = await sale({ status });
			await expect(resolve(customer.userId, body)).rejects.toMatchObject(failing("ORDER_NOT_PAYABLE"));
		}
	});

	test("the document given is kept only when the customer had none", async () => {
		const { body, customer } = await sale();
		await resolve(customer.userId, { ...body, cpf: HOLDER_CPF });
		const cpf = async () => (await prisma.customer.findUniqueOrThrow({ where: { id: customer.id } })).cpf;
		expect(await cpf()).toBe(CPF);
		await prisma.customer.update({ data: { cpf: null }, where: { id: customer.id } });
		await expect(resolve(customer.userId, body)).rejects.toMatchObject(failing("DOCUMENT_REQUIRED"));
		expect(await resolve(customer.userId, body, { requireDocument: false })).toMatchObject({
			document: null,
		});
		await expect(resolve(customer.userId, { ...body, cpf: "111.111.111-11" })).rejects.toMatchObject(
			failing("INVALID_DOCUMENT"),
		);
		expect(await cpf()).toBeNull();
		expect(await resolve(customer.userId, { ...body, cpf: "111.444.777-35" })).toMatchObject({
			customer: { cpf: HOLDER_CPF },
			document: HOLDER_CPF,
		});
		expect(await cpf()).toBe(HOLDER_CPF);
	});

	test("the document of another customer of the company is refused, but may be used in another company", async () => {
		const first = await sale();
		const second = await sale({}, first.company);
		await prisma.customer.update({ data: { cpf: null }, where: { id: second.customer.id } });
		await expect(resolve(second.customer.userId, { ...second.body, cpf: CPF })).rejects.toMatchObject(
			failing("ACCOUNT_ALREADY_EXISTS"),
		);
		const elsewhere = await sale({}, await create.company());
		await prisma.customer.update({ data: { cpf: null }, where: { id: elsewhere.customer.id } });
		expect(await resolve(elsewhere.customer.userId, { ...elsewhere.body, cpf: CPF })).toMatchObject({
			document: CPF,
		});
	});

	test("a database failure while keeping the document is not taken for a repeated one", async () => {
		const { body, customer } = await sale();
		await prisma.customer.update({ data: { cpf: null }, where: { id: customer.id } });
		const failingDb = {
			company: prisma.company,
			customer: {
				findFirst: prisma.customer.findFirst.bind(prisma.customer),
				update: async () => Promise.reject(new Error("banco fora")),
			},
			order: prisma.order,
		} as unknown as typeof prisma;
		await expect(resolvePayingCustomer(failingDb, customer.userId, { ...body, cpf: CPF })).rejects.toThrow(
			"banco fora",
		);
	});

	test("a full name and a mobile number are needed", async () => {
		const { body, customer } = await sale();
		for (const name of [null, "Maria", "  Maria  "]) {
			await prisma.user.update({ data: { name }, where: { id: customer.userId } });
			await expect(resolve(customer.userId, body)).rejects.toMatchObject(failing("NAME_REQUIRED"));
		}
		await prisma.user.update({ data: { name: "Maria Silva" }, where: { id: customer.userId } });
		for (const phone of [null, "558133333333"]) {
			await prisma.customer.update({ data: { phone }, where: { id: customer.id } });
			await expect(resolve(customer.userId, body)).rejects.toMatchObject(failing("PHONE_REQUIRED"));
		}
	});

	test("the document of the order wins over the company's, and an unregistered company has no wallet", async () => {
		const own = await sale({ cnpj: "99888777000166" });
		expect((await resolve(own.customer.userId, own.body)).order.cnpj).toBe("99888777000166");
		const bare = await sale({}, await create.company({ cnpj: null }));
		expect(await resolve(bare.customer.userId, bare.body)).toMatchObject({
			merchant: undefined,
			order: { cnpj: null },
		});
		await prisma.company.update({
			data: { legalName: "Razão Ltda", simpayMerchantId: "m1" },
			where: { id: bare.company.id },
		});
		expect(await resolve(bare.customer.userId, bare.body)).toMatchObject({
			merchant: { cnpj: null, legalName: "Razão Ltda" },
		});
	});
});

describe("payment attempts", () => {
	const contextOf = ({ body, customer }: Sale) => resolvePayingCustomer(prisma, customer.userId, body);

	test("concurrent starts leave one active attempt with the amounts of the order", async () => {
		const target = await sale({ buyerFeeTotalCents: 537, deliveryFee: 700, subtotal: 10_000 });
		const context = await contextOf(target);
		const results = await Promise.allSettled([
			startPaymentAttempt(prisma, context, "pix"),
			startPaymentAttempt(prisma, context, "pix"),
		]);
		expect(results.some(({ status }) => status === "fulfilled")).toBe(true);
		const rows = await target.attempts();
		expect(rows).toMatchObject([
			{
				amountCents: 11_237,
				baseAmountCents: 10_700,
				companyId: target.company.id,
				deliveryAmountCents: 700,
				itemsAmountCents: 10_000,
				merchantAmountCents: null,
				platformFeeCents: null,
			},
		]);
		// The database itself refuses a second active attempt.
		await expect(
			Promise.resolve(prisma.paymentAttempt.create({ data: { ...rows[0]!, id: crypto.randomUUID() } })),
		).rejects.toMatchObject({ code: "P2002" });
	});

	test("the loser of a race is told the payment is in progress, and other failures are not hidden", async () => {
		const context = await contextOf(await sale());
		const blind = (error: unknown) =>
			({
				paymentAttempt: { create: async () => Promise.reject(error), findFirst: async () => null },
			}) as unknown as typeof prisma;
		await expect(startPaymentAttempt(blind({ code: "P2002" }), context, "pix")).rejects.toMatchObject(
			failing("PAYMENT_PROCESSING"),
		);
		await expect(startPaymentAttempt(blind(new Error("banco fora")), context, "pix")).rejects.toThrow(
			"banco fora",
		);
	});

	test("a failed attempt allows another one and stays as it was", async () => {
		const target = await sale();
		const context = await contextOf(target);
		const { attempt: failed } = await startPaymentAttempt(prisma, context, "pix");
		await prisma.paymentAttempt.update({ data: { state: "failed" }, where: { id: failed.id } });
		const { attempt, created } = await startPaymentAttempt(prisma, context, "credit_card");
		expect(created).toBe(true);
		expect(attempt.id).not.toBe(failed.id);
		expect((await target.attempts())[0]).toMatchObject({ method: "pix", state: "failed" });
	});

	test("an order whose fees and freight exceed its total is not charged", async () => {
		const target = await sale({ buyerFeeTotalCents: 300, total: 200 });
		await expect(target.payByPix()).rejects.toMatchObject(failing("PAYMENT_PROCESSING"));
		expect(simpay.charges).toEqual([]);
	});
});

describe("PIX", () => {
	test("charges the total of the order in the company's wallet and returns the code", async () => {
		const target = await sale({ buyerFeeTotalCents: 200, deliveryFee: 800 });
		const pix = await target.payByPix();
		expect(pix).toMatchObject({ amount: 6_000, pixContent: "copia-e-cola", pixQrcode: "data:qr" });
		const [charge] = simpay.charges;
		expect(charge).toMatchObject({
			merchant: target.company.id,
			params: {
				charge: { amountCents: 5_800, deliveryAmountCents: 800, itemsAmountCents: 5_000 },
				document: CPF,
				document_type: "CPF",
				expectedTotalCents: 6_000,
				merchantDocument: target.company.cnpj,
			},
		});
		expect(await target.payment()).toMatchObject({
			amount: 6_000,
			method: "pix",
			netAmountCents: 5_900,
			simpayPaymentId: charge!.paymentId,
			status: "pending",
			token: pix.token,
		});
		expect(await target.attempts()).toMatchObject([
			{ id: charge!.key, providerTransactionId: charge!.transactionId, state: "pending" },
		]);
		expect((await target.saved()).status).toBe("awaiting_payment");
	});

	test("coming back shows the same code instead of charging again", async () => {
		const target = await sale();
		const first = await target.payByPix();
		expect(await target.payByPix()).toEqual(first);
		expect(simpay.charges).toHaveLength(1);
	});

	test("a lost answer is recovered with the same key, never charged twice", async () => {
		const target = await sale();
		simpay.loses = new Error("timeout");
		await expect(target.payByPix()).rejects.toMatchObject(failing("PAYMENT_PROCESSING"));
		expect(await target.payment()).toBeNull();
		simpay.offline = true;
		await expect(target.payByPix()).rejects.toMatchObject({
			description: "fora do ar",
			message: "PAYMENT_PROCESSING",
		});
		simpay.offline = false;
		expect(await target.payByPix()).toMatchObject({ amount: 5_000, pixQrcode: "data:qr" });
		expect(simpay.charges).toHaveLength(1);
		expect(await target.payment()).toMatchObject({ simpayPaymentId: simpay.charges[0]!.paymentId });
	});

	test("a charge of another value is never linked to the order", async () => {
		const target = await sale();
		simpay.loses = new Error("timeout");
		await target.payByPix().catch(() => {});
		simpay.charges[0]!.totalAmountCents = 4_999;
		await expect(target.payByPix()).rejects.toMatchObject(failing("PAYMENT_PROCESSING"));
		expect(await target.payment()).toBeNull();
	});

	test("a recovered charge never takes the place of the one that paid the order", async () => {
		const target = await sale();
		simpay.loses = new Error("timeout");
		await target.payByPix().catch(() => {});
		await create.payment(target.order, { simpayPaymentId: "paid", status: "confirmed" });
		await expect(target.payByPix()).rejects.toMatchObject(failing("PAYMENT_ALREADY_CONFIRMED"));
		expect(await target.payment()).toMatchObject({ simpayPaymentId: "paid", status: "confirmed" });
	});

	test("a definitive refusal lets the customer try again; an unknown one does not", async () => {
		const target = await sale();
		for (const [error, expected, state] of [
			[refusal(422), "PIX_FAILED", "failed"],
			[refusal(400), "PIX_FAILED", "failed"],
			[refusal(422, "base inválida", "COPRODUCTION_BASE_INVALID"), "PAYMENT_PROCESSING", "failed"],
			[refusal(500), "PAYMENT_PROCESSING", "submitting"],
		] as const) {
			simpay.refuses = error;
			await expect(target.payByPix()).rejects.toMatchObject(failing(expected));
			expect((await target.attempts()).at(-1)).toMatchObject({ state });
		}
		expect(await target.attempts()).toHaveLength(4);
	});

	test("a charge without a code tells an invalid document apart from other causes", async () => {
		for (const [answer, expected] of [
			[{ internal_msg: "CPF inválido" }, "INVALID_DOCUMENT"],
			[{ status_details: "documento recusado" }, "INVALID_DOCUMENT"],
			[{ message: "limite" }, "PIX_FAILED"],
			[{}, "PIX_FAILED"],
		] as const) {
			const target = await sale();
			simpay.pixAnswer = { pix_content: null, pix_qrcode: null, status: "FAILED", ...answer };
			await expect(target.payByPix()).rejects.toMatchObject(failing(expected));
			expect(await target.payment()).toBeNull();
			expect(await target.attempts()).toMatchObject([{ state: "failed" }]);
			simpay.pixAnswer = { pix_qrcode: null, pix_qrcode_url: "https://qr.test/1.png" };
			expect(await target.payByPix()).toMatchObject({ pixQrcode: "https://qr.test/1.png" });
		}
	});

	test("an expired code is replaced on the same payment", async () => {
		const target = await sale();
		const { token } = await target.payByPix();
		const [first] = simpay.charges;
		await new ApplySimpayPaymentStatus(prisma).execute(first!.paymentId, "EXPIRED");
		await prisma.paymentAttempt.updateMany({
			data: { state: "failed" },
			where: { orderId: target.order.id },
		});
		expect(await target.payByPix()).toMatchObject({ token });
		expect(await target.payment()).toMatchObject({
			simpayPaymentId: simpay.charges[1]!.paymentId,
			status: "pending",
		});
	});

	describe("when the price moved since the order", () => {
		beforeEach(() => {
			simpay.refuses = refusal(409, "mudou", "QUOTE_CHANGED", { expectedTotalCents: 5_250 });
		});
		afterEach(() => setChargeQuoteSource(null));

		test("the order takes the new total and the customer confirms it before paying", async () => {
			setChargeQuoteSource({
				quotePayment: async (_, { amountCents }) => ({
					additiveFeeCents: 250,
					additiveRevision: "r2",
					baseAmountCents: amountCents,
					buyerInterestCents: 0,
					feeMode: "ADDITIVE_ONLY",
					netAmountCents: amountCents,
					sellerFeeCents: 0,
					totalAmountCents: amountCents + 250,
				}),
			});
			for (const method of ["payByPix", "payByCard"] as const) {
				const company = await create.company();
				const product = await create.product(company, { basePriceCents: 2_500 });
				const target = await sale({ items: [{ product, quantity: 2 }] }, company);
				await expect(target[method]()).rejects.toMatchObject({
					description: "O valor do pedido mudou para R$ 52,50. Confirme para pagar.",
					message: "PRICE_CHANGED",
				});
				expect(await target.saved()).toMatchObject({
					buyerFeeRevision: "r2",
					buyerFeeTotalCents: 250,
					total: 5_250,
				});
				expect(await target.payment()).toBeNull();
				const { refuses } = simpay;
				simpay.refuses = undefined;
				await target[method]();
				expect(await target.payment()).toMatchObject({ amount: 5_250 });
				simpay.refuses = refuses;
			}
		});

		test("without a new quote the order keeps its price", async () => {
			for (const [reason, description] of [
				[refusal(503, "sem cotação"), "sem cotação"],
				["?", undefined],
			] as const) {
				setChargeQuoteSource({ quotePayment: async () => Promise.reject(reason) });
				const target = await sale();
				await expect(target.payByPix()).rejects.toMatchObject({ description, message: "PAYMENT_PROCESSING" });
				expect(await target.saved()).toMatchObject({ total: 5_000 });
			}
		});
	});
});

describe("card", () => {
	test("an approved charge confirms the order; the number is never stored", async () => {
		const target = await sale();
		expect(await target.payByCard()).toMatchObject({ status: "confirmed" });
		expect(simpay.tokenized).toMatchObject([{ holderDocument: HOLDER_CPF, number: "4242424242424242" }]);
		expect(simpay.charges[0]!.params).toMatchObject({
			bin: "424242",
			document: HOLDER_CPF,
			installments: 1,
			token: "token-4242",
		});
		expect(await target.payment()).toMatchObject({
			amount: 5_000,
			method: "credit_card",
			netAmountCents: 4_900,
			status: "confirmed",
		});
		expect(await target.saved()).toMatchObject({ status: "recebido" });
		expect(await target.attempts()).toMatchObject([{ state: "confirmed" }]);
		expect(await target.cards()).toEqual([]);
		// The holder's document does not replace the customer's.
		expect(await prisma.customer.findUniqueOrThrow({ where: { id: target.customer.id } })).toMatchObject({
			cpf: CPF,
		});
	});

	test("one approved at once keeps the coproducers' share and the seller fee, also over an unpaid PIX", async () => {
		simpay.cardShares = { coproductionCents: 700, sellerFeeCents: 40 };
		const direct = await sale();
		await direct.payByCard();
		const afterPix = await sale();
		await afterPix.payByPix();
		await afterPix.payByCard();
		for (const target of [direct, afterPix])
			expect(await target.payment()).toMatchObject({
				coproductionCents: 700,
				method: "credit_card",
				netAmountCents: 4_900,
				sellerFeeCents: 40,
				status: "confirmed",
			});
	});

	test("one under analysis waits, and trying again only asks for its result", async () => {
		const target = await sale();
		simpay.cardStatus = "PENDING";
		const { status, token } = await target.payByCard();
		expect(status).toBe("pending");
		expect((await target.saved()).status).toBe("awaiting_payment");
		expect(await target.payByCard()).toEqual({ status: "pending", token });
		simpay.charges[0]!.status = "COMPLETED";
		expect(await target.payByCard()).toEqual({ status: "confirmed", token });
		expect(simpay.charges).toHaveLength(1);
		expect((await target.saved()).status).toBe("recebido");
		await expect(target.payByCard()).rejects.toMatchObject(failing("ORDER_NOT_PAYABLE"));
	});

	test("a refused one can be tried again with another card", async () => {
		const target = await sale();
		simpay.cardStatus = "REJECTED";
		await expect(target.payByCard()).rejects.toMatchObject(failing("CARD_DECLINED"));
		simpay.refuses = refusal(422, "Saldo insuficiente");
		await expect(target.payByCard()).rejects.toMatchObject({
			description: "Saldo insuficiente",
			message: "CARD_DECLINED",
		});
		simpay.refuses = refusal(400, "base", "COPRODUCTION_X");
		await expect(target.payByCard()).rejects.toMatchObject(failing("PAYMENT_PROCESSING"));
		expect((await target.attempts()).map(({ state }) => state)).toEqual(["failed", "failed", "failed"]);
		simpay.refuses = undefined;
		simpay.cardStatus = "COMPLETED";
		expect(await target.payByCard()).toMatchObject({ status: "confirmed" });
	});

	test("an unknown outcome keeps the attempt, whose result is then recovered", async () => {
		const target = await sale();
		simpay.loses = refusal(504, "demorou");
		await expect(target.payByCard()).rejects.toMatchObject({
			description: "demorou",
			message: "PAYMENT_PROCESSING",
		});
		expect(await target.attempts()).toMatchObject([{ state: "submitting" }]);
		simpay.loses = undefined;
		expect(await target.payByCard()).toMatchObject({ status: "confirmed" });
		expect(simpay.charges).toHaveLength(1);
	});

	test("a card that cannot be read frees the attempt without charging", async () => {
		const target = await sale();
		for (const [error, expected] of [
			[refusal(400, "CVV inválido"), { description: "CVV inválido", message: "CARD_TOKENIZATION_FAILED" }],
			[new Error("rede"), { message: "rede" }],
		] as const) {
			simpay.onTokenize = async () => Promise.reject(error);
			await expect(target.payByCard()).rejects.toMatchObject(expected);
		}
		const bare = await sale({}, await create.company({ cnpj: null }));
		await expect(bare.payByCard()).rejects.toMatchObject(failing("CARD_TOKENIZATION_FAILED"));
		for (const [data, expected] of [
			[{ card: undefined }, "CARD_REQUIRED"],
			[{ cpf: undefined, holderCpf: undefined }, "DOCUMENT_REQUIRED"],
			[{ holderCpf: "11222333000181" }, "INVALID_DOCUMENT"],
		] as const) {
			simpay.onTokenize = async () => {};
			await expect(target.payByCard(data)).rejects.toMatchObject(failing(expected));
		}
		expect((await target.attempts()).every(({ state }) => state === "failed")).toBe(true);
		expect(simpay.charges).toEqual([]);
	});

	test("an order paid meanwhile is not charged", async () => {
		const target = await sale();
		simpay.onTokenize = async () => void (await create.payment(target.order, { status: "confirmed" }));
		await expect(target.payByCard()).rejects.toMatchObject(failing("PAYMENT_ALREADY_CONFIRMED"));
		await expect(target.payByCard()).rejects.toMatchObject(failing("PAYMENT_ALREADY_CONFIRMED"));
		expect(simpay.charges).toEqual([]);
	});

	describe("replacing an unpaid PIX", () => {
		test("cancels it first and charges on the same payment", async () => {
			const target = await sale();
			const { token } = await target.payByPix();
			expect(await target.payByCard()).toEqual({ status: "confirmed", token });
			expect(simpay.charges.map(({ method, status }) => [method, status])).toEqual([
				["pix", "FAILED"],
				["card", "COMPLETED"],
			]);
			expect(await target.payment()).toMatchObject({
				method: "credit_card",
				pixContent: null,
				pixQrcode: null,
				simpayPaymentId: simpay.charges[1]!.paymentId,
			});
			expect((await target.attempts()).map(({ state }) => state)).toEqual(["failed", "confirmed"]);
		});

		test("one already paid confirms the order and the card is not charged", async () => {
			const target = await sale();
			await target.payByPix();
			simpay.charges[0]!.status = "COMPLETED";
			await expect(target.payByCard()).rejects.toMatchObject(failing("PAYMENT_ALREADY_CONFIRMED"));
			expect(await target.saved()).toMatchObject({ status: "recebido" });
			expect(simpay.charges).toHaveLength(1);
		});

		test("one paid at the very moment of the cancellation also wins", async () => {
			const target = await sale();
			await target.payByPix();
			const cancel = simpay.cancelPayment;
			simpay.cancelPayment = async (...args) => {
				Object.assign(simpay.charges[0]!, { coproductionCents: 400, status: "COMPLETED" });
				return cancel(...args);
			};
			await expect(target.payByCard()).rejects.toMatchObject(failing("PAYMENT_ALREADY_CONFIRMED"));
			expect(await target.payment()).toMatchObject({
				coproductionCents: 400,
				method: "pix",
				sellerFeeCents: 30,
				status: "confirmed",
			});
			expect(await target.attempts()).toMatchObject([{ state: "confirmed" }]);
			expect(simpay.charges).toHaveLength(1);
		});

		test("one that expired meanwhile needs no cancellation", async () => {
			const target = await sale();
			await target.payByPix();
			simpay.charges[0]!.status = "EXPIRED";
			simpay.cancelPayment = async () => Promise.reject(new Error("must not be called"));
			expect(await target.payByCard()).toMatchObject({ status: "confirmed" });
		});

		test("while it cannot be cancelled the card is not charged", async () => {
			const target = await sale();
			await target.payByPix();
			simpay.cancelPayment = async () => Promise.reject(refusal(503, "fora do ar"));
			await expect(target.payByCard()).rejects.toMatchObject({
				description: "fora do ar",
				message: "PAYMENT_PROCESSING",
			});
			simpay.cancelPayment = async () => ({ status: "PENDING" });
			await expect(target.payByCard()).rejects.toMatchObject(failing("PAYMENT_PROCESSING"));
			expect(simpay.charges).toHaveLength(1);
			expect(await target.payment()).toMatchObject({ method: "pix", status: "pending" });
		});
	});

	describe("saved", () => {
		test("only when asked, the first one as default, with the nickname", async () => {
			const target = await sale();
			await target.payByCard({ cardNickname: "  Pessoal ", saveCard: true });
			expect(await target.cards()).toMatchObject([
				{
					bin: "424242",
					cardToken: "token-4242",
					holderDocument: HOLDER_CPF,
					isDefault: true,
					last4: "4242",
					nickname: "Pessoal",
				},
			]);
			const again = shop(target.company, target.unit, target.customer, await create.order(target));
			await again.payByCard({
				card: { ...newCard, number: "5555555555554444" },
				cardNickname: " ",
				saveCard: true,
			});
			expect(await target.cards()).toMatchObject([
				{ isDefault: true },
				{ isDefault: false, last4: "4444", nickname: null },
			]);
		});

		test("is charged by its token, and gains the holder's document when it had none", async () => {
			const target = await sale();
			const { id } = await savedCard(target.customer.id, { holderDocument: null });
			await expect(
				target.payByCard({ card: undefined, holderCpf: undefined, savedCardId: id }),
			).rejects.toMatchObject(failing("DOCUMENT_REQUIRED"));
			await target.payByCard({ card: undefined, savedCardId: id });
			expect(simpay.tokenized).toEqual([]);
			expect(simpay.charges[0]!.params).toMatchObject({ document: HOLDER_CPF, token: "saved-token" });
			expect(await target.cards()).toMatchObject([{ holderDocument: HOLDER_CPF }]);
			const again = shop(target.company, target.unit, target.customer, await create.order(target));
			await again.payByCard({ card: undefined, holderCpf: CPF, savedCardId: id });
			expect(simpay.charges[1]!.params).toMatchObject({ document: HOLDER_CPF });
		});

		test("another customer's, or one without its first digits, is not charged", async () => {
			const target = await sale();
			const foreign = await savedCard((await sale({}, target.company)).customer.id);
			await expect(target.payByCard({ card: undefined, savedCardId: foreign.id })).rejects.toMatchObject(
				failing("SAVED_CARD_NOT_FOUND"),
			);
			for (const bin of [null, "4242"]) {
				const { id } = await savedCard(target.customer.id, { bin });
				await expect(target.payByCard({ card: undefined, savedCardId: id })).rejects.toMatchObject(
					failing("SAVED_CARD_REAUTH_REQUIRED"),
				);
			}
			expect(simpay.charges).toEqual([]);
			expect((await target.attempts()).every(({ state }) => state === "failed")).toBe(true);
		});

		test("can be replaced in place, keeping its default mark, only by its owner and with consent", async () => {
			const target = await sale();
			const old = await savedCard(target.customer.id, { bin: null, isDefault: true, last4: "0000" });
			const foreign = await savedCard((await sale()).customer.id);
			for (const data of [
				{ replaceSavedCardId: old.id },
				{ card: undefined, replaceSavedCardId: old.id, saveCard: true },
				{ replaceSavedCardId: foreign.id, saveCard: true },
			])
				await expect(target.payByCard(data)).rejects.toMatchObject(failing("SAVED_CARD_NOT_FOUND"));
			expect(simpay.charges).toEqual([]);
			await target.payByCard({ replaceSavedCardId: old.id, saveCard: true });
			expect(await target.cards()).toMatchObject([
				{ bin: "424242", id: old.id, isDefault: true, last4: "4242" },
			]);
		});

		test("failing to save never undoes a payment already charged", async () => {
			const target = await sale();
			const old = await savedCard(target.customer.id);
			simpay.onCharge = async () => void (await prisma.savedCard.delete({ where: { id: old.id } }));
			expect(await target.payByCard({ replaceSavedCardId: old.id, saveCard: true })).toMatchObject({
				status: "confirmed",
			});
			expect(await target.payment()).toMatchObject({ status: "confirmed" });
			expect(await target.cards()).toEqual([]);
			expect(log).toHaveBeenCalled();
		});

		test("are listed only to their owner in that company, the default first and without the token", async () => {
			const { company, customer } = await sale();
			const [plain, main] = [
				await savedCard(customer.id, { holderDocument: null }),
				await savedCard(customer.id, { isDefault: true }),
			];
			await savedCard((await sale({}, company)).customer.id);
			const list = new ListSavedCards(prisma);
			const cards = await list.execute(customer.userId, company.slug);
			expect(cards.map(({ holderCpfRequired, id }) => [id, holderCpfRequired])).toEqual([
				[main.id, false],
				[plain.id, true],
			]);
			expect(JSON.stringify(cards)).not.toContain("saved-token");
			expect(await list.execute(customer.userId, (await create.company()).slug)).toEqual([]);
			expect(await list.execute(customer.userId, "inexistente")).toEqual([]);
		});

		test("deleting the default promotes the newest one left", async () => {
			const { company, customer } = await sale();
			const remove = (id: string, slug = company.slug) =>
				new DeleteSavedCard(prisma).execute(customer.userId, slug, id);
			const main = await savedCard(customer.id, { createdAt: new Date("2030-01-01"), isDefault: true });
			const oldest = await savedCard(customer.id, { createdAt: new Date("2030-01-02") });
			const middle = await savedCard(customer.id, { createdAt: new Date("2030-01-03") });
			const newest = await savedCard(customer.id, { createdAt: new Date("2030-01-04") });
			const foreign = await savedCard((await sale({}, company)).customer.id);
			const other = await create.company();
			for (const attempt of [
				() => remove(foreign.id),
				() => remove(main.id, other.slug),
				() => remove(main.id, "inexistente"),
			])
				await expect(attempt()).rejects.toMatchObject(failing("SAVED_CARD_NOT_FOUND"));
			const defaults = async () =>
				(await prisma.savedCard.findMany({ where: { customerId: customer.id, isDefault: true } })).map(
					({ id }) => id,
				);
			await remove(middle.id);
			expect(await defaults()).toEqual([main.id]);
			await remove(main.id);
			expect(await defaults()).toEqual([newest.id]);
			await remove(oldest.id);
			expect(await defaults()).toEqual([newest.id]);
			await remove(newest.id);
			expect(await prisma.savedCard.count({ where: { customerId: customer.id } })).toBe(0);
			expect(await prisma.savedCard.count({ where: { id: foreign.id } })).toBe(1);
		});
	});
});

describe("confirming", () => {
	const emails: { status: string; to: string }[] = [];
	const outbox: WhatsAppSender = { deliveryMode: "outbox", sendMessage: async () => {} };
	const confirm = (token: string, expected?: string) =>
		new ConfirmPayment(prisma, { send: async email => void emails.push(email) }, outbox).execute(
			token,
			expected,
		);
	beforeEach(() => void emails.splice(0));
	const rewards = async ({ customer }: Sale) => ({
		cashback: (await prisma.cashbackLedger.findMany({ where: { customerId: customer.id } })).map(
			({ amount, type }) => [type, amount],
		),
		points: (await prisma.loyaltyLedger.findMany({ where: { customerId: customer.id } })).map(
			({ amount, type }) => [type, amount],
		),
	});

	test("repeated and simultaneous notices move the order, reward and notify once", async () => {
		const target = await sale({ buyerFeeTotalCents: 5_000, subtotal: 1_999 });
		await prisma.customer.update({ data: { notificationEmail: true }, where: { id: target.customer.id } });
		await prisma.companyWhatsAppConnection.create({
			data: { companyId: target.company.id, connectedPhone: "5581900000000", sessionName: "s1" } as never,
		});
		const { token } = await create.payment(target.order);
		const results = await Promise.all([confirm(token), confirm(token), confirm(token)]);
		expect(results.filter(Boolean)).toHaveLength(1);
		expect(await confirm(token)).toBe(false);
		expect(await target.saved()).toMatchObject({
			status: "recebido",
			statusEvents: [{ status: "recebido" }],
		});
		expect(await target.payment()).toMatchObject({ confirmedAt: expect.any(Date), status: "confirmed" });
		// Rounded down, over the order without the platform fees.
		expect(await rewards(target)).toEqual({ cashback: [["accrual", 199]], points: [["earn", 99]] });
		expect(emails).toMatchObject([{ status: "recebido", to: target.customer.user.email }]);
		expect(await prisma.whatsAppNotification.findMany({ where: { orderId: target.order.id } })).toMatchObject(
			[{ companyId: target.company.id }],
		);
	});

	test("no rewards when the company or the unit switched them off, nor when they round to zero", async () => {
		for (const setup of [
			async ({ company }: Sale) =>
				prisma.company.update({ data: { loyaltyEnabled: false }, where: { id: company.id } }),
			async ({ unit }: Sale) =>
				prisma.unit.update({ data: { loyaltyEnabled: false }, where: { id: unit.id } }),
			async ({ unit }: Sale) =>
				prisma.unit.update({ data: { cashbackPercent: 0, loyaltyPointsRate: 0 }, where: { id: unit.id } }),
		]) {
			const target = await sale();
			await setup(target);
			expect(await confirm((await create.payment(target.order)).token)).toBe(true);
			expect(await rewards(target)).toEqual({ cashback: [], points: [] });
		}
	});

	test("the promised window starts counting now", async () => {
		const target = await sale({ estimatedMaxMinutes: 50, estimatedMinMinutes: 30 });
		await confirm((await create.payment(target.order)).token);
		const { confirmedAt } = (await target.payment())!;
		const after = (minutes: number) => new Date(confirmedAt!.getTime() + minutes * 60_000);
		expect(await target.saved()).toMatchObject({
			estimatedDeliveryFromAt: after(30),
			estimatedDeliveryToAt: after(50),
			estimatedPrepEndAt: after(20),
		});
		const without = await sale();
		await confirm((await create.payment(without.order)).token);
		expect(await without.saved()).toMatchObject({ estimatedDeliveryFromAt: null });
	});

	test("the charge must be the one of the payment, and the token must exist", async () => {
		const target = await sale();
		const { token } = await create.payment(target.order, { simpayPaymentId: "current" });
		expect(await confirm(token, "older")).toBe(false);
		expect(await target.saved()).toMatchObject({ status: "awaiting_payment" });
		expect(await confirm(token, "current")).toBe(true);
		await expect(confirm("inexistente")).rejects.toMatchObject(failing("PAYMENT_NOT_FOUND"));
	});

	describe("the purchase sent to Meta", () => {
		const consent = {
			consent: true,
			consentedAt: "2030-01-01T00:00:00Z",
			consentVersion: "v1",
			deviceId: "device",
			fbp: "fbp",
			ip: "1.2.3.4",
			sourceUrl: "https://loja.test/checkout",
		};
		const hash = (value: string) => createHash("sha256").update(value).digest("hex");
		async function tracked(
			marketingAttribution: Record<string, unknown> | undefined,
			order: Parameters<typeof create.order>[1] = {},
		) {
			const company = await create.company({ metaCapiToken: "secret", metaPixelId: "company-pixel" });
			const target = await sale({ marketingAttribution: marketingAttribution as never, ...order }, company);
			return {
				...target,
				event: async (method = "pix") => {
					await confirm((await create.payment(target.order, { method })).token);
					return prisma.marketingEvent.findMany({ where: { orderId: target.order.id } });
				},
			};
		}

		test("has the paid value, the items and only hashed personal data", async () => {
			const company = await create.company();
			const product = await create.product(company);
			const { customer, event, order } = await tracked(consent, {
				items: [{ product, quantity: 3 }],
				subtotal: 3_000,
			});
			await prisma.customer.update({ data: { phone: "5581999999999" }, where: { id: customer.id } });
			await prisma.user.update({ data: { name: "José  da Silva" }, where: { id: customer.userId } });
			const events = await event("credit_card");
			expect(events).toMatchObject([
				{
					eventId: `purchase_${order.id}`,
					payload: {
						custom_data: {
							contents: [{ id: product.id, item_price: 10, quantity: 3 }],
							currency: "BRL",
							num_items: 3,
							payment_method: "card",
							value: 30,
						},
						user_data: {
							em: [hash(customer.user.email)],
							external_id: [hash(customer.id), hash("device")],
							fn: [hash("jose")],
							ln: [hash("da silva")],
							ph: [hash("5581999999999")],
						},
					},
					paymentMethod: "card",
				},
			]);
			expect(JSON.stringify(events)).not.toContain(customer.user.email);
		});

		test("leaves out what is unknown or was not verified", async () => {
			const { customer, event } = await tracked({ ...consent, deviceId: undefined });
			await prisma.customer.update({ data: { phone: "81999999999" }, where: { id: customer.id } });
			await prisma.user.update({
				data: { emailVerified: false, name: "Maria" },
				where: { id: customer.userId },
			});
			const [event1] = await event();
			const { user_data: data } = event1!.payload as { user_data: Record<string, unknown> };
			expect(data).toMatchObject({
				external_id: [hash(customer.id)],
				fn: [hash("maria")],
				ph: [hash("5581999999999")],
			});
			expect(data).not.toHaveProperty("em");
			expect(data).not.toHaveProperty("ln");
			const anonymous = await tracked(consent);
			await prisma.customer.update({ data: { phone: null }, where: { id: anonymous.customer.id } });
			await prisma.user.update({
				data: { email: `${crypto.randomUUID()}@phone.local`, name: null, phoneNumber: null },
				where: { id: anonymous.customer.userId },
			});
			const [second] = await anonymous.event();
			const payload = second!.payload as { user_data: Record<string, unknown> };
			for (const key of ["em", "fn", "ln", "ph"]) expect(payload.user_data).not.toHaveProperty(key);
		});

		test("does not exist without consent, credentials, an online payment or a value", async () => {
			for (const attribution of [
				undefined,
				{ ...consent, consent: false },
				{ ...consent, consentVersion: undefined },
				{ ...consent, consentedAt: undefined },
			])
				expect(await (await tracked(attribution)).event()).toEqual([]);
			expect(await (await tracked(consent)).event("cash")).toEqual([]);
			expect(await (await tracked(consent, { subtotal: 0 })).event()).toEqual([]);
			const untracked = await tracked(consent);
			await prisma.company.update({ data: { metaCapiToken: null }, where: { id: untracked.company.id } });
			expect(await untracked.event()).toEqual([]);
		});
	});
});

describe("status of a payment", () => {
	const apply = (...args: Parameters<ApplySimpayPaymentStatus["execute"]>) =>
		new ApplySimpayPaymentStatus(prisma).execute(...args);

	test("approval stores what SimIntPay settled and tells whoever is waiting", async () => {
		const target = await sale();
		const { token } = await create.payment(target.order, { simpayPaymentId: `p-${target.order.id}` });
		const heard: string[] = [];
		const stop = paymentStatusEvents.subscribe(token, status => heard.push(status));
		const id = `p-${target.order.id}`;
		expect(await apply(id, "PENDING")).toEqual({ found: true, status: "pending" });
		expect(await apply(id, "COMPLETED", (await create.company()).id)).toEqual({
			found: false,
			status: "not_found",
		});
		expect(await target.payment()).toMatchObject({ status: "pending" });
		expect(
			await apply(id, "COMPLETED", target.company.id, 300, 20, {
				netAmountCents: 4_700,
				totalAmountCents: 5_000,
			}),
		).toEqual({ found: true, status: "confirmed" });
		expect(await target.payment()).toMatchObject({
			coproductionCents: 300,
			netAmountCents: 4_700,
			sellerFeeCents: 20,
			status: "confirmed",
			totalAmountCents: 5_000,
		});
		// A late refusal does not undo it.
		expect(await apply(id, "FAILED")).toEqual({ found: true, status: "confirmed" });
		stop();
		expect(heard).toEqual(["confirmed"]);
	});

	test("a refusal arriving with an approval, or the reverse, ends in one status only", async () => {
		for (let round = 0; round < 5; round++) {
			const target = await sale();
			const id = `p-${target.order.id}`;
			await create.payment(target.order, { simpayPaymentId: id });
			const answers = await Promise.all([
				apply(id, "FAILED"),
				apply(id, "COMPLETED"),
				apply(id, "FAILED"),
				apply(id, "COMPLETED"),
			]);
			const { status } = (await target.payment())!;
			expect(answers.every(answer => answer.status === status)).toBe(true);
			expect((await target.saved()).status).toBe(status === "confirmed" ? "recebido" : "awaiting_payment");
		}
	});

	test("is read by its owner only, refreshed from SimIntPay while pending", async () => {
		const status = (userId: string, token: string, remote?: boolean) =>
			new GetPaymentStatus(prisma, simpay.client).execute(userId, token, remote);
		for (const pay of ["payByPix", "payByCard"] as const) {
			const target = await sale();
			simpay.cardStatus = "PENDING";
			const { token } = await target[pay]();
			const charge = simpay.charges.at(-1)!;
			const { userId } = target.customer;
			expect(await status(userId, token)).toEqual({ status: "pending" });
			Object.assign(charge, { coproductionCents: 150, status: "COMPLETED" });
			expect(await status(userId, token, false)).toEqual({ status: "pending" });
			simpay.offline = true;
			expect(await status(userId, token)).toEqual({ status: "pending" });
			simpay.offline = false;
			await expect(status((await sale()).customer.userId, token)).rejects.toMatchObject(
				failing("PAYMENT_NOT_FOUND"),
			);
			expect(await status(userId, token)).toEqual({ status: "confirmed" });
			expect(await target.payment()).toMatchObject({ coproductionCents: 150, sellerFeeCents: 30 });
			simpay.offline = true;
			expect(await status(userId, token)).toEqual({ status: "confirmed" });
			simpay.offline = false;
		}
	});
});

describe("SimIntPay events", () => {
	const SECRET = "webhook-secret";
	async function integrated(target: Sale) {
		await prisma.companySimpayIntegration.create({
			data: {
				companyId: target.company.id,
				encryptedWebhookSecret: encryptSimpaySecret(SECRET),
				platformId: `platform-${target.company.id}`,
				registrationId: "r",
				status: "READY",
			},
		});
		return target;
	}
	const eventOf = (target: Sale, data: Record<string, unknown> = {}) => ({
		eventId: crypto.randomUUID(),
		externalMerchantId: target.company.id,
		kind: "payment.updated",
		paymentId: simpay.charges.at(-1)?.paymentId,
		platformId: `platform-${target.company.id}`,
		requestId: simpay.charges.at(-1)?.key,
		status: simpay.charges.at(-1)?.status,
		transactionId: simpay.charges.at(-1)?.transactionId,
		updatedAt: new Date().toISOString(),
		...data,
	});
	const sign = (raw: string) => createHmac("sha256", SECRET).update(raw).digest("hex");
	const receive = (target: Sale, event: unknown) => {
		const raw = typeof event === "string" ? event : JSON.stringify(event);
		return receiveCanonicalWebhook(prisma, simpay.client, target.company.id, raw, sign(raw));
	};
	const inbox = ({ company }: Sale) =>
		prisma.simpayWebhookInbox.findMany({ orderBy: { createdAt: "asc" }, where: { companyId: company.id } });

	test("an approval confirms the order with the settled values, once however often it comes", async () => {
		const target = await integrated(await sale());
		await target.payByPix();
		Object.assign(simpay.charges[0]!, { coproductionCents: 250, status: "COMPLETED" });
		const event = eventOf(target);
		await receive(target, event);
		await receive(target, event);
		await receive(target, eventOf(target));
		expect(await target.payment()).toMatchObject({
			coproductionCents: 250,
			sellerFeeCents: 30,
			status: "confirmed",
		});
		expect(await target.attempts()).toMatchObject([{ state: "confirmed" }]);
		expect((await target.saved()).statusEvents).toHaveLength(1);
		expect(await prisma.cashbackLedger.count({ where: { orderId: target.order.id } })).toBe(1);
		expect((await inbox(target)).map(({ processedAt }) => processedAt !== null)).toEqual([true, true]);
	});

	test("the same event delivered twice at once is accepted both times and kept once", async () => {
		const target = await integrated(await sale());
		await target.payByPix();
		simpay.charges[0]!.status = "COMPLETED";
		const event = eventOf(target);
		const answers = await Promise.all(Array.from({ length: 5 }, () => receive(target, event)));
		expect(answers).toEqual(Array.from({ length: 5 }, () => ({ ok: true })));
		expect(await inbox(target)).toHaveLength(1);
		expect((await target.saved()).statusEvents).toHaveLength(1);
	});

	test("a refusal after the approval changes nothing", async () => {
		const target = await integrated(await sale());
		await target.payByPix();
		simpay.charges[0]!.status = "COMPLETED";
		await receive(target, eventOf(target));
		await receive(target, eventOf(target, { status: "FAILED" }));
		expect(await target.payment()).toMatchObject({ status: "confirmed" });
		expect(await target.saved()).toMatchObject({ status: "recebido" });
	});

	test("a refusal frees the order for another attempt, whose result an old event cannot change", async () => {
		const target = await integrated(await sale());
		await target.payByPix();
		const old = eventOf(target, { status: "COMPLETED" });
		await receive(target, eventOf(target, { status: "EXPIRED" }));
		expect(await target.attempts()).toMatchObject([{ state: "failed" }]);
		await target.payByPix();
		await receive(target, old);
		expect(await target.payment()).toMatchObject({
			simpayPaymentId: simpay.charges[1]!.paymentId,
			status: "pending",
		});
		expect((await inbox(target)).every(({ processedAt }) => processedAt)).toBe(true);
	});

	test("one that arrives before the answer of the charge, or while SimIntPay is out, waits for the next round", async () => {
		const target = await integrated(await sale());
		simpay.loses = new Error("timeout");
		await target.payByPix().catch(() => {});
		simpay.loses = undefined;
		simpay.charges[0]!.status = "COMPLETED";
		await receive(target, eventOf(target));
		expect((await inbox(target))[0]!.processedAt).toBeNull();
		await create.payment(target.order);
		simpay.offline = true;
		await drainCanonicalWebhooks(prisma, simpay.client);
		expect(await target.payment()).toMatchObject({ status: "pending" });
		simpay.offline = false;
		await drainCanonicalWebhooks(prisma, simpay.client);
		expect(await target.payment()).toMatchObject({ status: "confirmed" });
		expect((await inbox(target))[0]!.processedAt).not.toBeNull();
	});

	test("without the acquirer's id the transaction identifies the charge", async () => {
		const target = await integrated(await sale());
		await target.payByCard({}).catch(() => {});
		const fresh = await integrated(await sale());
		const { attempt } = await startPaymentAttempt(
			prisma,
			await resolvePayingCustomer(prisma, fresh.customer.userId, fresh.body),
			"credit_card",
		);
		await create.payment(fresh.order, { method: "credit_card" });
		await receive(
			fresh,
			eventOf(fresh, { paymentId: null, requestId: attempt.id, status: "FAILED", transactionId: "tx-only" }),
		);
		expect(await fresh.payment()).toMatchObject({ simpayPaymentId: "tx-only", status: "failed" });
	});

	test("events of another charge, attempt or company never touch the payment", async () => {
		const target = await integrated(await sale());
		const other = await integrated(await sale());
		await target.payByPix();
		for (const data of [
			{ transactionId: "tx-other" },
			{ paymentId: "pay-other" },
			{ requestId: null },
			{ requestId: "inexistente" },
			{ transactionId: undefined },
		])
			await receive(target, eventOf(target, { status: "COMPLETED", ...data }));
		await receive(other, { ...eventOf(other), requestId: simpay.charges[0]!.key, status: "COMPLETED" });
		await prisma.payment.updateMany({
			data: { simpayPaymentId: "relinked" },
			where: { orderId: target.order.id },
		});
		await receive(target, eventOf(target, { status: "COMPLETED" }));
		expect(await target.payment()).toMatchObject({ simpayPaymentId: "relinked", status: "pending" });
	});

	test("one still pending is recorded without a decision", async () => {
		const target = await integrated(await sale());
		await target.payByPix();
		await receive(target, eventOf(target));
		expect(await target.payment()).toMatchObject({ status: "pending" });
		expect(await target.attempts()).toMatchObject([{ state: "pending" }]);
		expect((await inbox(target))[0]!.processedAt).not.toBeNull();
	});

	test("a withdrawal event settles the withdrawal", async () => {
		const target = await integrated(await sale());
		const { id } = await prisma.withdrawal.create({
			data: {
				companyId: target.company.id,
				grossAmountCents: 1_000,
				pixKey: "x",
				requestedById: (await create.staff(target.company, "owner")).id,
			},
		});
		await receive(target, eventOf(target, { kind: "withdrawal.updated", status: "COMPLETED" }));
		await receive(
			target,
			eventOf(target, {
				kind: "withdrawal.updated",
				rejectionReason: "Conta",
				requestId: id,
				status: "REJECTED",
				withdrawalId: "w1",
			}),
		);
		expect(await prisma.withdrawal.findUniqueOrThrow({ where: { id } })).toMatchObject({
			externalWithdrawalId: "w1",
			rejectionReason: "Conta",
			status: "REJECTED",
		});
		const [incomplete] = await inbox(target);
		expect(incomplete!.processedAt).toBeNull();
	});

	test("anything not signed with the company's secret, or not addressed to it, is refused and not kept", async () => {
		const target = await integrated(await sale());
		const other = await integrated(await sale());
		const valid = JSON.stringify(
			eventOf(target, { kind: "withdrawal.updated", status: "PENDING", withdrawalId: "w" }),
		);
		const send = (raw: string, signature: string | null, { company } = target) =>
			receiveCanonicalWebhook(prisma, simpay.client, company.id, raw, signature);
		const unintegrated = await sale();
		for (const attempt of [
			() => send(valid, null),
			() => send(valid, "curta"),
			() => send(valid, "0".repeat(64)),
			() => send(`${valid} `, sign(valid)),
			() => send(valid, sign(valid), other),
			() => send(valid, sign(valid), unintegrated),
			() => receive(target, "{"),
			() => receive(target, eventOf(target, { kind: "outro" })),
			() =>
				receive(
					target,
					eventOf(target, { kind: "withdrawal.updated", platformId: "outra", status: "PENDING" }),
				),
			() =>
				receive(
					target,
					eventOf(target, { kind: "withdrawal.updated", status: "PENDING", updatedAt: "ontem" }),
				),
		])
			await expect(attempt()).rejects.toMatchObject(failing("WITHDRAWAL_WEBHOOK_UNAUTHORIZED"));
		await prisma.companySimpayIntegration.update({
			data: { status: "PENDING_OWNER" },
			where: { companyId: target.company.id },
		});
		await expect(send(valid, sign(valid))).rejects.toMatchObject(failing("WITHDRAWAL_WEBHOOK_UNAUTHORIZED"));
		expect([...(await inbox(target)), ...(await inbox(other)), ...(await inbox(unintegrated))]).toEqual([]);
	});

	test("events that never match a payment do not hold back the ones after them", async () => {
		const target = await integrated(await sale());
		await target.payByPix();
		const stray = Array.from({ length: 101 }, () => eventOf(target, { requestId: null }));
		await prisma.simpayWebhookInbox.createMany({
			data: stray.map(payload => ({ companyId: target.company.id, eventId: payload.eventId, payload })),
		});
		simpay.charges[0]!.status = "COMPLETED";
		await receive(target, eventOf(target));
		expect(await target.payment()).toMatchObject({ status: "confirmed" });
	});

	test("a stored event in an old format is skipped without stopping the others", async () => {
		const target = await integrated(await sale());
		await prisma.simpayWebhookInbox.create({
			data: { companyId: target.company.id, eventId: "old", payload: { antigo: true } },
		});
		await target.payByPix();
		simpay.charges[0]!.status = "COMPLETED";
		await receive(target, eventOf(target));
		expect(await target.payment()).toMatchObject({ status: "confirmed" });
	});
});

describe("reconciliation of pending payments", () => {
	const previous = process.env.COMPANY_SLUG;
	const reconcile = ({ company }: Sale) => {
		process.env.COMPANY_SLUG = company.slug;
		return new ReconcilePendingPayments(prisma, simpay.client).execute();
	};
	beforeAll(() => prisma.simpayWebhookInbox.deleteMany());
	afterAll(() => {
		process.env.COMPANY_SLUG = previous;
	});

	test("settles payments of the deployed company only", async () => {
		const [mine, foreign] = [await sale(), await sale()];
		await mine.payByPix();
		await foreign.payByPix();
		for (const charge of simpay.charges) charge.status = "COMPLETED";
		await reconcile(mine);
		expect(await mine.payment()).toMatchObject({ status: "confirmed" });
		expect(await foreign.payment()).toMatchObject({ status: "pending" });
		for (const slug of ["", "inexistente"]) {
			process.env.COMPANY_SLUG = slug;
			expect(await new ReconcilePendingPayments(prisma, simpay.client).execute()).toBe(0);
		}
		expect(await foreign.payment()).toMatchObject({ status: "pending" });
	});

	test("recovers a charge whose answer was lost, without charging again", async () => {
		const target = await sale();
		simpay.loses = new Error("timeout");
		await target.payByCard().catch(() => {});
		expect(await target.payment()).toBeNull();
		await reconcile(target);
		expect(await target.payment()).toMatchObject({
			simpayPaymentId: simpay.charges[0]!.paymentId,
			status: "confirmed",
		});
		expect(await target.saved()).toMatchObject({ status: "recebido" });
		expect(simpay.charges).toHaveLength(1);
	});

	test("a recovered approval keeps the coproducers' share, which reports deduct", async () => {
		const target = await sale();
		await target.payByPix();
		Object.assign(simpay.charges[0]!, { coproductionCents: 700, status: "COMPLETED" });
		await reconcile(target);
		expect(await target.payment()).toMatchObject({
			coproductionCents: 700,
			netAmountCents: 4_900,
			status: "confirmed",
		});
	});

	test("payments without an attempt are asked by their charge; one failure does not stop the rest", async () => {
		const company = await create.company();
		const sales = [
			await sale({}, company),
			await sale({}, company),
			await sale({}, company),
			await sale({}, company),
		];
		const [approved, waiting, unknown, card] = sales as [Sale, Sale, Sale, Sale];
		simpay.cardStatus = "PENDING";
		for (const target of [approved, waiting, unknown]) await target.payByPix();
		await card.payByCard();
		await prisma.paymentAttempt.deleteMany({ where: { companyId: company.id } });
		simpay.charges[0]!.status = "COMPLETED";
		simpay.charges[2]!.paymentId = "sumiu";
		simpay.charges[3]!.status = "REJECTED";
		expect(await reconcile(approved)).toBe(2);
		expect(await Promise.all(sales.map(async target => (await target.payment())!.status))).toEqual([
			"confirmed",
			"pending",
			"pending",
			"failed",
		]);
		expect(log).toHaveBeenCalledTimes(1);
	});

	test("leaves closed orders and unreachable attempts as they are", async () => {
		const target = await sale();
		await target.payByPix();
		simpay.offline = true;
		await reconcile(target);
		expect(await target.attempts()).toMatchObject([{ state: "pending" }]);
		simpay.offline = false;
		simpay.charges[0]!.status = "COMPLETED";
		await prisma.order.update({ data: { status: "falta_de_pagamento" }, where: { id: target.order.id } });
		expect(await reconcile(target)).toBe(0);
		expect(await target.payment()).toMatchObject({ status: "pending" });
	});

	test("runs at once and periodically, one round at a time, surviving failures, until stopped", async () => {
		const ticks: (() => void)[] = [];
		const interval = spyOn(globalThis, "setInterval").mockImplementation(((run: () => void) => {
			ticks.push(run);
			return { unref() {} };
		}) as never);
		const clear = spyOn(globalThis, "clearInterval").mockImplementation(() => {});
		try {
			process.env.COMPANY_SLUG = "qualquer";
			const rounds: ((error?: Error) => void)[] = [];
			const db = {
				company: {
					findUnique: () =>
						new Promise((resolve, reject) => rounds.push(error => (error ? reject(error) : resolve(null)))),
				},
			} as unknown as typeof prisma;
			const stop = startPendingPaymentReconciliation(db, simpay.client);
			ticks[0]!();
			expect(rounds).toHaveLength(1);
			rounds[0]!(new Error("banco fora"));
			await Bun.sleep(1);
			expect(log).toHaveBeenCalledTimes(1);
			ticks[0]!();
			expect(rounds).toHaveLength(2);
			rounds[1]!();
			stop();
			expect(clear).toHaveBeenCalledTimes(1);
		} finally {
			interval.mockRestore();
			clear.mockRestore();
		}
	});
});

describe("refunds", () => {
	/** Confirmed payment of R$ 50,00 that earned R$ 5,00 and 250 points and used R$ 3,00 and 20 points. */
	async function paid(payment: Parameters<typeof create.payment>[1] = {}) {
		const target = await sale({
			cashbackCentsRedeemed: 300,
			loyaltyPointsRedeemed: 20,
			status: "recebido",
			total: 5_000,
		});
		await create.payment(target.order, { simpayPaymentId: "charge", status: "confirmed", ...payment });
		const entry = { customerId: target.customer.id, orderId: target.order.id };
		await prisma.cashbackLedger.create({ data: { ...entry, amount: 500, type: "accrual" } });
		await prisma.loyaltyLedger.create({ data: { ...entry, amount: 250, type: "earn" } });
		return {
			...target,
			refund: (
				data: Parameters<RefundPayment["execute"]>[2],
				companyId: string | null = target.company.id,
				userId?: string,
			) => new RefundPayment(prisma, simpay.client).execute(companyId, target.order.id, data, userId),
			refunds: () =>
				prisma.refund.findMany({ orderBy: { createdAt: "asc" }, where: { orderId: target.order.id } }),
			reversals: async () => ({
				cashback: (
					await prisma.cashbackLedger.findMany({
						orderBy: { amount: "asc" },
						where: { ...entry, type: "reversal" },
					})
				).map(({ amount }) => amount),
				points: (
					await prisma.loyaltyLedger.findMany({
						orderBy: { amount: "asc" },
						where: { ...entry, type: "reversal" },
					})
				).map(({ amount }) => amount),
			}),
		};
	}

	test("a full one goes through SimIntPay and undoes what was earned and used", async () => {
		const target = await paid();
		const { id: userId } = await create.staff(target.company, "owner");
		expect(await target.refund({ method: "gateway", reason: "Sem insumo" }, undefined, userId)).toMatchObject(
			{ amount: 5_000, externalId: "refund-1", method: "gateway", reason: "Sem insumo", status: "completed" },
		);
		expect(simpay.refunds).toEqual([
			{ amountCents: 5_000, merchant: target.company.id, paymentId: "charge" },
		]);
		expect(await target.payment()).toMatchObject({
			refundedAmount: 5_000,
			refundedAt: expect.any(Date),
			status: "refunded",
		});
		expect(await target.saved()).toMatchObject({ refundedCents: 5_000 });
		expect(await target.refunds()).toMatchObject([
			{ companyId: target.company.id, status: "completed", userId },
		]);
		expect(await target.reversals()).toEqual({ cashback: [-500, 300], points: [-250, 20] });
		await expect(target.refund({ method: "manual" })).rejects.toMatchObject(
			failing("REFUND_EXCEEDS_PAYMENT"),
		);
	});

	test("partial ones add up, and the rewards are undone only when everything is back", async () => {
		const target = await paid();
		await target.refund({ amount: 2_000, method: "manual" });
		expect(simpay.refunds).toEqual([]);
		expect(await target.payment()).toMatchObject({ refundedAmount: 2_000, status: "partially_refunded" });
		expect(await target.reversals()).toEqual({ cashback: [], points: [] });
		await expect(target.refund({ amount: 3_001, method: "gateway" })).rejects.toMatchObject(
			failing("REFUND_EXCEEDS_PAYMENT"),
		);
		await expect(target.refund({ amount: 0, method: "manual" })).rejects.toMatchObject(
			failing("REFUND_EXCEEDS_PAYMENT"),
		);
		await target.refund({ method: "cashback" });
		expect(await target.payment()).toMatchObject({ refundedAmount: 5_000, status: "refunded" });
		expect(await target.saved()).toMatchObject({ refundedCents: 5_000 });
		expect(await target.reversals()).toEqual({ cashback: [-500, 300], points: [-250, 20] });
	});

	test("an order without rewards gets no ledger entries", async () => {
		const target = await sale({ status: "recebido" });
		await create.payment(target.order, { status: "confirmed" });
		await new RefundPayment(prisma, simpay.client).execute(null, target.order.id, { method: "manual" });
		expect(await target.payment()).toMatchObject({ status: "refunded" });
		expect(await prisma.cashbackLedger.count({ where: { orderId: target.order.id } })).toBe(0);
		expect(await prisma.loyaltyLedger.count({ where: { orderId: target.order.id } })).toBe(0);
	});

	test("one refused by SimIntPay is recorded, changes nothing else and can be tried again", async () => {
		const target = await paid();
		const accept = simpay.refundPayment;
		simpay.refundPayment = async () => Promise.reject(refusal(422, "Saldo insuficiente"));
		await expect(target.refund({ method: "gateway" })).rejects.toMatchObject({
			description: "Saldo insuficiente",
			message: "REFUND_FAILED",
		});
		expect(await target.payment()).toMatchObject({ refundedAmount: 0, status: "confirmed" });
		expect(await target.saved()).toMatchObject({ refundedCents: 0 });
		simpay.refundPayment = accept;
		await target.refund({ method: "gateway" });
		expect((await target.refunds()).map(({ status }) => status)).toEqual(["failed", "completed"]);
		expect(await target.payment()).toMatchObject({ refundedAmount: 5_000 });
	});

	/** What SimIntPay does: it takes no idempotency key, but does not refund again what already went back in full. */
	function gateway(chargeCents = 5_000) {
		const state = { calls: 0, loseAnswer: undefined as unknown, returnedCents: 0 };
		simpay.refundPayment = async (_scope, _payment, { amountCents }) => {
			state.calls++;
			await Bun.sleep(20);
			if (state.returnedCents < chargeCents) {
				if (state.returnedCents + amountCents > chargeCents) throw refusal(409, "Valor acima do saldo");
				state.returnedCents += amountCents;
			}
			if (state.loseAnswer) throw state.loseAnswer;
			return { externalId: "tx" };
		};
		return state;
	}
	/** As if the last request had been made minutes ago. */
	const later = (orderId: string) =>
		prisma.$executeRaw`UPDATE "refund" SET "updatedAt" = now() AT TIME ZONE 'utc' - interval '3 minutes' WHERE "orderId" = ${orderId}`;

	test("simultaneous full ones reach SimIntPay once", async () => {
		const target = await paid();
		const state = gateway();
		const results = await Promise.allSettled(
			Array.from({ length: 4 }, () => target.refund({ method: "gateway" })),
		);
		expect(state).toMatchObject({ calls: 1, returnedCents: 5_000 });
		expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
		for (const result of results)
			if (result.status === "rejected") expect(result.reason).toMatchObject(failing("REFUND_FAILED"));
		expect((await target.refunds()).map(({ status }) => status)).toEqual(["completed"]);
		expect(await target.saved()).toMatchObject({ refundedCents: 5_000 });
		expect(await target.reversals()).toEqual({ cashback: [-500, 300], points: [-250, 20] });
	});

	test("simultaneous partial ones all pass while they fit, and only those", async () => {
		const target = await paid();
		const state = gateway();
		const results = await Promise.allSettled(
			Array.from({ length: 4 }, () => target.refund({ amount: 2_500, method: "gateway" })),
		);
		expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(2);
		expect(state).toMatchObject({ calls: 2, returnedCents: 5_000 });
		expect(await target.payment()).toMatchObject({ refundedAmount: 5_000, status: "refunded" });
		expect(await target.saved()).toMatchObject({ refundedCents: 5_000 });
		expect(await target.reversals()).toEqual({ cashback: [-500, 300], points: [-250, 20] });
	});

	test("a manual one cannot return the money that SimIntPay is returning", async () => {
		const target = await paid();
		gateway();
		const results = await Promise.allSettled([
			target.refund({ method: "gateway" }),
			target.refund({ method: "manual" }),
		]);
		expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
		expect(await target.payment()).toMatchObject({ refundedAmount: 5_000 });
	});

	describe("when SimIntPay's answer is lost", () => {
		// The last one is what SimIntPay answers when the acquirer times out.
		const losses = [new Error("timeout"), refusal(504, "demorou"), refusal(400, "A DOM recusou o estorno")];

		test("a full one stays reserved and is resumed later, without returning the money twice", async () => {
			for (const loss of losses) {
				const target = await paid();
				const state = gateway();
				state.loseAnswer = loss;
				await expect(target.refund({ method: "gateway" })).rejects.toMatchObject(failing("REFUND_FAILED"));
				expect(await target.refunds()).toMatchObject([{ amount: 5_000, status: "pending" }]);
				expect(await target.payment()).toMatchObject({ refundedAmount: 0, status: "confirmed" });
				state.loseAnswer = undefined;
				for (const data of [
					{ method: "gateway" },
					{ method: "manual" },
					{ amount: 1, method: "cashback" },
				] as const)
					await expect(target.refund(data)).rejects.toMatchObject({
						description: expect.stringContaining("R$ 50,00"),
						message: "REFUND_FAILED",
					});
				expect(state.calls).toBe(1);

				await later(target.order.id);
				await expect(target.refund({ amount: 1, method: "gateway" })).rejects.toMatchObject(
					failing("REFUND_FAILED"),
				);
				expect(state.calls).toBe(1);
				await expect(target.refund({ method: "manual" })).rejects.toMatchObject(failing("REFUND_FAILED"));
				const results = await Promise.allSettled([
					target.refund({ method: "gateway" }),
					target.refund({ amount: 5_000, method: "gateway" }),
				]);
				expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
				expect(state).toMatchObject({ calls: 2, returnedCents: 5_000 });
				expect(await target.refunds()).toMatchObject([{ status: "completed" }]);
				expect(await target.saved()).toMatchObject({ refundedCents: 5_000 });
			}
		});

		test("a crash during the request leaves the same reservation behind", async () => {
			const target = await paid();
			simpay.refundPayment = () => new Promise(() => {});
			void target.refund({ method: "gateway" });
			while (!(await target.refunds()).length) await Bun.sleep(5);
			const state = gateway();
			await expect(target.refund({ method: "gateway" })).rejects.toMatchObject(failing("REFUND_FAILED"));
			expect(state.calls).toBe(0);
			await later(target.order.id);
			expect(await target.refund({ method: "gateway" })).toMatchObject({
				amount: 5_000,
				status: "completed",
			});
		});

		test("a resumed one that is refused frees the money for another way", async () => {
			const target = await paid();
			gateway().loseAnswer = new Error("timeout");
			await target.refund({ method: "gateway" }).catch(() => {});
			// Already being handled there: says nothing about the first request.
			for (const [status, state] of [
				[409, "pending"],
				[422, "pending"],
				[400, "failed"],
			] as const) {
				await later(target.order.id);
				simpay.refundPayment = async () => Promise.reject(refusal(status, "motivo"));
				await expect(target.refund({ method: "gateway" })).rejects.toMatchObject(failing("REFUND_FAILED"));
				expect(await target.refunds()).toMatchObject([{ status: state }]);
			}
			expect(await target.refund({ method: "manual" })).toMatchObject({ amount: 5_000, status: "completed" });
		});

		test("an answer that arrives after the refund was resumed does not count twice", async () => {
			const target = await paid();
			const answers: (() => void)[] = [];
			simpay.refundPayment = () => new Promise(resolve => answers.push(() => resolve({ externalId: "tx" })));
			const waitFor = async (count: number) => {
				while (answers.length < count) await Bun.sleep(5);
			};
			const first = target.refund({ method: "gateway" });
			await waitFor(1);
			await later(target.order.id);
			const second = target.refund({ method: "gateway" });
			await waitFor(2);
			for (const answer of answers) answer();
			expect((await first).id).toBe((await second).id);
			expect(await target.payment()).toMatchObject({ refundedAmount: 5_000 });
			expect(await target.saved()).toMatchObject({ refundedCents: 5_000 });
			expect(await target.reversals()).toEqual({ cashback: [-500, 300], points: [-250, 20] });
		});

		test("a partial one is never repeated: SimIntPay could return it again. The rest can still be refunded", async () => {
			const target = await paid();
			const state = gateway();
			state.loseAnswer = new Error("timeout");
			await target.refund({ amount: 2_000, method: "gateway" }).catch(() => {});
			state.loseAnswer = undefined;
			await later(target.order.id);
			for (const method of ["gateway", "manual"] as const)
				await expect(target.refund({ amount: 3_001, method })).rejects.toMatchObject({
					description: expect.stringContaining("R$ 20,00"),
					message: "REFUND_FAILED",
				});
			expect(await target.refund({ method: "gateway" })).toMatchObject({ amount: 3_000 });
			expect(state).toMatchObject({ calls: 2, returnedCents: 5_000 });
			expect((await target.refunds()).map(({ amount, status }) => [amount, status])).toEqual([
				[2_000, "pending"],
				[3_000, "completed"],
			]);
		});

		test("the rest of a charge partly returned by hand is not repeated either", async () => {
			const target = await paid();
			const state = gateway();
			await target.refund({ amount: 1_000, method: "manual" });
			state.loseAnswer = new Error("timeout");
			await target.refund({ method: "gateway" }).catch(() => {});
			await later(target.order.id);
			await expect(target.refund({ method: "gateway" })).rejects.toMatchObject(failing("REFUND_FAILED"));
			expect(state).toMatchObject({ calls: 1, returnedCents: 4_000 });
		});

		test("the rest of a charge partly returned by SimIntPay is resumed", async () => {
			const target = await paid();
			const state = gateway();
			await target.refund({ amount: 1_000, method: "gateway" });
			state.loseAnswer = new Error("timeout");
			await target.refund({ method: "gateway" }).catch(() => {});
			state.loseAnswer = undefined;
			await later(target.order.id);
			expect(await target.refund({ method: "gateway" })).toMatchObject({ amount: 4_000 });
			expect(state.returnedCents).toBe(5_000);
			expect(await target.payment()).toMatchObject({ refundedAmount: 5_000, status: "refunded" });
		});
	});

	test("needs a settled payment of the company, made online when the money goes back that way", async () => {
		const target = await paid();
		await expect(target.refund({ method: "manual" }, (await create.company()).id)).rejects.toMatchObject(
			failing("ORDER_NOT_FOUND"),
		);
		for (const status of ["pending", "failed"])
			await expect((await paid({ status })).refund({ method: "manual" })).rejects.toMatchObject(
				failing("PAYMENT_NOT_REFUNDABLE"),
			);
		await expect((await paid({ simpayPaymentId: null })).refund({ method: "gateway" })).rejects.toMatchObject(
			failing("PAYMENT_NOT_REFUNDABLE"),
		);
		const unpaid = await sale();
		await expect(
			new RefundPayment(prisma, simpay.client).execute(null, unpaid.order.id, { method: "manual" }),
		).rejects.toMatchObject(failing("PAYMENT_NOT_REFUNDABLE"));
		expect(simpay.refunds).toEqual([]);
		expect(await target.payment()).toMatchObject({ refundedAmount: 0 });
	});
});
