import { expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";
import { setChargeQuoteSource } from "@/modules/platformFees/chargeQuote";
import { PaymentProviderError } from "@/shared/infra/paymentProviderError";
import type { SimpayClient } from "@/shared/infra/simpay";
import type { PrismaInstance } from "@/shared/infra/sql";
import {
	attemptCharge,
	recoverPaymentAttempt,
	repriceOrderAfterQuoteChange,
	startPaymentAttempt,
} from "./payment-attempts";
import type { PayingCustomerContext } from "./resolvePayingCustomer";

const context = {
	companyId: "company",
	merchant: { externalMerchantId: "company", integrationKey: "sim-delivery_shop" },
	order: { buyerFeeTotalCents: 537, id: "order", total: 10537 },
} as PayingCustomerContext;
function fixture() {
	let saved: any = null;
	let payment: any = null;
	const db = {
		order: { update: mock(async () => ({})) },
		payment: {
			findFirst: async () => payment,
			findUnique: async () => payment,
			updateMany: async ({ where, data }: any) => {
				if (payment.status !== where.status) return { count: 0 };
				Object.assign(payment, data);
				return { count: 1 };
			},
			upsert: mock(async ({ create }: any) => {
				payment = { id: "payment", status: "pending", token: "public", ...create };
				return payment;
			}),
		},
		paymentAttempt: {
			create: mock(async ({ data }: any) => {
				saved = { id: "attempt", state: "preparing", ...data };
				return saved;
			}),
			findFirst: async () => saved,
			findUniqueOrThrow: async () => saved,
			update: async ({ data }: any) => Object.assign(saved, data),
		},
	};
	return { db: db as unknown as PrismaInstance, saved: () => saved };
}
test("same order retains stable attempt and frozen base before network submission", async () => {
	const f = fixture();
	const first = await startPaymentAttempt(f.db, context, "pix");
	expect(first.created).toBe(true);
	expect(first.attempt).toMatchObject({ amountCents: 10537, baseAmountCents: 10000, state: "preparing" });
	expect(first.attempt).not.toHaveProperty("merchantAmountCents");
	expect(attemptCharge(first.attempt, [{ id: "item", quantity: 2, unitPrice: 5000 }])).toEqual({
		charge: {
			amountCents: 10000,
			deliveryAmountCents: 0,
			items: [{ key: "item", quantity: 2, unitPriceCents: 5000 }],
			itemsAmountCents: 10000,
		},
		expectedTotalCents: 10537,
	});
	expect((await startPaymentAttempt(f.db, context, "pix")).created).toBe(false);
	expect(f.db.paymentAttempt.create).toHaveBeenCalledTimes(1);
	await expect(
		startPaymentAttempt(f.db, { ...context, order: { ...context.order, total: 10538 } }, "pix"),
	).rejects.toThrow("PAYMENT_PROCESSING");
	await expect(startPaymentAttempt(f.db, context, "credit_card")).rejects.toThrow("PAYMENT_PROCESSING");
});
test("unknown network outcome only queries existing key and never starts another charge", async () => {
	const f = fixture();
	await startPaymentAttempt(f.db, context, "pix");
	const client = {
		createPixPayment: mock(async () => ({})),
		getPaymentAttempt: mock(async () => {
			throw new Error("timeout");
		}),
	};
	await expect(
		recoverPaymentAttempt(f.db, client as unknown as SimpayClient, context, "attempt"),
	).rejects.toThrow("PAYMENT_PROCESSING");
	expect(client.getPaymentAttempt).toHaveBeenCalledWith(context.merchant, "attempt");
	expect(client.createPixPayment).not.toHaveBeenCalled();
	expect(f.saved().state).toBe("preparing");
});
test("recovery rejects changed amount before linking a payment and applies terminal failure", async () => {
	const f = fixture();
	await startPaymentAttempt(f.db, context, "pix");
	const client = {
		getPaymentAttempt: mock(async () => ({
			amountCents: 1,
			paymentId: "gateway",
			status: "FAILED",
			transactionId: "transaction",
		})),
	};
	await expect(
		recoverPaymentAttempt(f.db, client as unknown as SimpayClient, context, "attempt"),
	).rejects.toThrow("PAYMENT_PROCESSING");
	expect(f.db.payment.upsert).not.toHaveBeenCalled();
	client.getPaymentAttempt.mockResolvedValue({
		amountCents: 10537,
		paymentId: "gateway",
		status: "FAILED",
		transactionId: "transaction",
	});
	expect(
		(await recoverPaymentAttempt(f.db, client as unknown as SimpayClient, context, "attempt")).status,
	).toBe("failed");
	expect(f.saved().state).toBe("failed");
});
test("terminal rejection without acquirer ID recovers by transaction; pending without ID remains uncertain", async () => {
	const f = fixture();
	await startPaymentAttempt(f.db, context, "credit_card");
	const client = {
		getPaymentAttempt: mock(async () => ({
			amountCents: 10537,
			paymentId: null,
			status: "PENDING",
			transactionId: "transaction",
		})),
	};
	await expect(
		recoverPaymentAttempt(f.db, client as unknown as SimpayClient, context, "attempt"),
	).rejects.toThrow("PAYMENT_PROCESSING");
	expect(f.db.payment.upsert).not.toHaveBeenCalled();
	client.getPaymentAttempt.mockResolvedValue({
		amountCents: 10537,
		paymentId: null,
		status: "FAILED",
		transactionId: "transaction",
	});
	expect(
		(await recoverPaymentAttempt(f.db, client as unknown as SimpayClient, context, "attempt")).status,
	).toBe("failed");
	expect(f.saved().providerTransactionId).toBe("transaction");
	expect(f.saved().providerPaymentId).toBe("transaction");
});

test("old active allocation attempt retains original hash/contract while new attempts freeze item and freight cents", async () => {
	const f = fixture();
	const first = await startPaymentAttempt(f.db, context, "pix");
	expect(first.attempt).toMatchObject({ deliveryAmountCents: 0, itemsAmountCents: 10000 });
	const old = f.saved();
	delete old.itemsAmountCents;
	delete old.deliveryAmountCents;
	delete old.baseAmountCents;
	const stored =
		'{"orderId":"order","companyId":"company","method":"pix","amountCents":10537,"merchantAmountCents":10000,"platformFeeCents":537}';
	old.requestHash = createHash("sha256").update(stored).digest("hex");
	expect((await startPaymentAttempt(f.db, context, "pix")).created).toBe(false);
	expect(f.db.paymentAttempt.create).toHaveBeenCalledTimes(1);
});

test("recovery hides provider failure details without unlocking the attempt", async () => {
	const f = fixture();
	await startPaymentAttempt(f.db, context, "pix");
	const client = {
		getPaymentAttempt: mock(async () => {
			throw new PaymentProviderError("Simpay", "Credencial empresarial inválida", 401);
		}),
	};
	try {
		await recoverPaymentAttempt(f.db, client as unknown as SimpayClient, context, "attempt");
		throw new Error("expected recovery to fail");
	} catch (error) {
		expect(error).toMatchObject({ message: "PAYMENT_PROCESSING" });
		expect((error as { description?: string }).description).toBeUndefined();
	}
	expect(f.db.payment.upsert).not.toHaveBeenCalled();
	expect(f.saved().state).toBe("preparing");
});

test("recovery compares SimIntPay's buyer total, not the base it echoes as amountCents", async () => {
	const f = fixture();
	await startPaymentAttempt(f.db, context, "pix");
	const client = {
		getPaymentAttempt: mock(async () => ({
			amountCents: 10000,
			netAmountCents: 10000,
			paymentId: "gateway",
			status: "FAILED",
			totalAmountCents: 10537,
			transactionId: "transaction",
		})),
	};
	expect(
		(await recoverPaymentAttempt(f.db, client as unknown as SimpayClient, context, "attempt")).status,
	).toBe("failed");
	expect(f.db.payment.upsert).toHaveBeenCalledWith(
		expect.objectContaining({
			create: expect.objectContaining({ amount: 10537, netAmountCents: 10000, totalAmountCents: 10537 }),
		}),
	);
});

test("QUOTE_CHANGED re-quotes the same base, stores the new total and asks the buyer to confirm", async () => {
	const f = fixture();
	await startPaymentAttempt(f.db, context, "pix");
	setChargeQuoteSource({
		quotePayment: async (_scope, input) => ({
			additiveFeeCents: 600,
			additiveRevision: "rev_2",
			baseAmountCents: input.amountCents,
			buyerInterestCents: 0,
			feeMode: "ADDITIVE_ONLY",
			netAmountCents: input.amountCents,
			sellerFeeCents: 0,
			totalAmountCents: input.amountCents + 600,
		}),
	});
	try {
		await expect(repriceOrderAfterQuoteChange(f.db, context, "attempt", "PIX")).rejects.toMatchObject({
			description: "O valor do pedido mudou para R$ 106,00. Confirme para pagar.",
			message: "PRICE_CHANGED",
		});
		expect(f.saved().state).toBe("failed");
		expect((f.db as any).order.update).toHaveBeenCalledWith({
			data: { buyerFeeRevision: "rev_2", buyerFeeTotalCents: 600, total: 10600 },
			where: { id: "order" },
		});
	} finally {
		setChargeQuoteSource(null);
	}
});

test("the hash of stored attempts never changes, or a payment in progress would be refused after a deploy", async () => {
	const f = fixture();
	const { attempt } = await startPaymentAttempt(f.db, context, "pix");
	const stored =
		'{"orderId":"order","companyId":"company","method":"pix","amountCents":10537,"baseAmountCents":10000,"itemsAmountCents":10000,"deliveryAmountCents":0}';
	expect(attempt.requestHash).toBe(createHash("sha256").update(stored).digest("hex"));
	const old = f.saved();
	old.baseAmountCents = null;
	old.requestHash = createHash("sha256")
		.update(
			'{"orderId":"order","companyId":"company","method":"pix","amountCents":10537,"merchantAmountCents":10000,"platformFeeCents":537,"itemsAmountCents":10000,"deliveryAmountCents":0}',
		)
		.digest("hex");
	expect((await startPaymentAttempt(f.db, context, "pix")).created).toBe(false);
});

test("an attempt whose merchant base was not frozen is never charged", () => {
	const frozen = { amountCents: 100, baseAmountCents: 100, deliveryAmountCents: 0, itemsAmountCents: 100 };
	for (const field of ["baseAmountCents", "deliveryAmountCents", "itemsAmountCents"])
		expect(() => attemptCharge({ ...frozen, [field]: null })).toThrow("PAYMENT_PROCESSING");
});
