import { afterEach, expect, mock, test } from "bun:test";
import { createHmac } from "node:crypto";
import type { SimpayClient } from "@/shared/infra/simpay";
import { encryptSimpaySecret } from "@/shared/infra/simpay-secrets";
import type { PrismaInstance } from "@/shared/infra/sql";
import { drainCanonicalWebhooks, receiveCanonicalWebhook } from "./canonical-webhooks";

const previous = process.env.SIMPAY_CREDENTIALS_ENCRYPTION_KEY;
afterEach(() => {
	if (previous === undefined) delete process.env.SIMPAY_CREDENTIALS_ENCRYPTION_KEY;
	else process.env.SIMPAY_CREDENTIALS_ENCRYPTION_KEY = previous;
});
function fixture() {
	process.env.SIMPAY_CREDENTIALS_ENCRYPTION_KEY = "ab".repeat(32);
	const inbox: any[] = [];
	const attempt = {
		companyId: "company",
		id: "attempt",
		orderId: "order",
		providerPaymentId: "gateway",
		providerTransactionId: "transaction",
		state: "pending",
	};
	let payment: any = null;
	const db = {
		companySimpayIntegration: {
			findUnique: async () => ({
				encryptedWebhookSecret: encryptSimpaySecret("secret"),
				platformId: "platform",
				status: "READY",
			}),
		},
		payment: {
			findFirst: async () => payment,
			findUnique: async () => payment,
			update: async ({ data }: any) => Object.assign(payment, data),
			updateMany: mock(async ({ where, data }: any) => {
				if (payment.status !== where.status) return { count: 0 };
				Object.assign(payment, data);
				return { count: 1 };
			}),
		},
		paymentAttempt: {
			findFirst: async ({ where }: any) => (where.id && where.id !== attempt.id ? null : attempt),
			update: async ({ data }: any) => Object.assign(attempt, data),
		},
		simpayWebhookInbox: {
			createMany: async ({ data }: any) => {
				if (!inbox.some(r => r.eventId === data.eventId))
					inbox.push({ id: `inbox-${inbox.length}`, processedAt: null, ...data });
			},
			findMany: async () => inbox.filter(r => !r.processedAt),
			update: async ({ where, data }: any) =>
				Object.assign(
					inbox.find(r => r.id === where.id),
					data,
				),
		},
	};
	const event = {
		eventId: "event",
		externalMerchantId: "company",
		kind: "payment.updated",
		paymentId: "gateway",
		platformId: "platform",
		requestId: "attempt",
		status: "FAILED",
		transactionId: "transaction",
		updatedAt: new Date().toISOString(),
	};
	return {
		attempt,
		db: db as unknown as PrismaInstance,
		event,
		inbox,
		link: () => {
			payment = {
				id: "payment",
				orderId: "order",
				simpayPaymentId: "gateway",
				status: "pending",
				token: "public-token",
			};
			return payment;
		},
	};
}
const client = {} as SimpayClient;
const sign = (raw: string) => createHmac("sha256", "secret").update(raw).digest("hex");
test("HMAC uses exact raw bytes and rejects wrong tenant or platform before persistence", async () => {
	const f = fixture();
	for (const payload of [
		{ ...f.event, platformId: "other" },
		{ ...f.event, externalMerchantId: "other" },
	]) {
		const raw = JSON.stringify(payload);
		await expect(receiveCanonicalWebhook(f.db, client, "company", raw, sign(raw))).rejects.toThrow(
			"WITHDRAWAL_WEBHOOK_UNAUTHORIZED",
		);
	}
	const raw = JSON.stringify(f.event);
	await expect(receiveCanonicalWebhook(f.db, client, "company", `${raw} `, sign(raw))).rejects.toThrow(
		"WITHDRAWAL_WEBHOOK_UNAUTHORIZED",
	);
	expect(f.inbox).toHaveLength(0);
});
test("callback before HTTP response stays durable and replay applies terminal result once", async () => {
	const f = fixture();
	const raw = JSON.stringify(f.event);
	await receiveCanonicalWebhook(f.db, client, "company", raw, sign(raw));
	expect(f.inbox[0].processedAt).toBeNull();
	const payment = f.link();
	await drainCanonicalWebhooks(f.db, client);
	expect(payment.status).toBe("failed");
	expect(f.attempt.state).toBe("failed");
	await receiveCanonicalWebhook(f.db, client, "company", raw, sign(raw));
	expect(f.inbox).toHaveLength(1);
	expect(f.db.payment.updateMany).toHaveBeenCalledTimes(1);
});
test("callback cannot overwrite a different provider reference", async () => {
	const f = fixture();
	const payment = f.link();
	payment.simpayPaymentId = "different";
	const raw = JSON.stringify(f.event);
	await receiveCanonicalWebhook(f.db, client, "company", raw, sign(raw));
	expect(payment.status).toBe("pending");
	expect(f.inbox[0].processedAt).toBeNull();
});
