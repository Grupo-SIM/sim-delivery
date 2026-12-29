import { createHmac, timingSafeEqual } from "node:crypto";
import { Value } from "@sinclair/typebox/value";
import { t } from "elysia";
import { WithdrawalErrors } from "@/modules/withdrawals/errors";
import { WithdrawalService } from "@/modules/withdrawals/service";
import { DomainError } from "@/shared/errors";
import {
	isApprovedSimpayStatus,
	type SimpayChargeAmounts,
	type SimpayClient,
	simpayIntegrationKey,
} from "@/shared/infra/simpay";
import { decryptSimpaySecret } from "@/shared/infra/simpay-secrets";
import type { PrismaInstance } from "@/shared/infra/sql";
import { ApplySimpayPaymentStatus } from "./ApplySimpayPaymentStatus";

const Event = t.Object({
	eventId: t.String({ minLength: 1 }),
	externalMerchantId: t.String(),
	kind: t.Union([t.Literal("payment.updated"), t.Literal("withdrawal.updated")]),
	paymentId: t.Optional(t.Nullable(t.String())),
	platformId: t.String(),
	rejectionReason: t.Optional(t.Nullable(t.String())),
	requestId: t.Optional(t.Nullable(t.String())),
	status: t.String(),
	transactionId: t.Optional(t.String()),
	updatedAt: t.String(),
	withdrawalId: t.Optional(t.String()),
});
export async function receiveCanonicalWebhook(
	db: PrismaInstance,
	client: SimpayClient,
	companyId: string,
	raw: string,
	signature: string | null,
) {
	const integration = await db.companySimpayIntegration.findUnique({ where: { companyId } });
	if (!integration?.encryptedWebhookSecret || integration.status !== "READY")
		throw new DomainError(WithdrawalErrors.WITHDRAWAL_WEBHOOK_UNAUTHORIZED);
	const expected = createHmac("sha256", decryptSimpaySecret(integration.encryptedWebhookSecret))
		.update(raw)
		.digest("hex");
	if (
		!signature ||
		!/^[a-f0-9]{64}$/.test(signature) ||
		signature.length !== expected.length ||
		!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
	)
		throw new DomainError(WithdrawalErrors.WITHDRAWAL_WEBHOOK_UNAUTHORIZED);
	let payload: unknown;
	try {
		payload = JSON.parse(raw);
	} catch {
		throw new DomainError(WithdrawalErrors.WITHDRAWAL_WEBHOOK_UNAUTHORIZED);
	}
	if (
		!Value.Check(Event, payload) ||
		payload.externalMerchantId !== companyId ||
		payload.platformId !== integration.platformId ||
		Number.isNaN(Date.parse(payload.updatedAt))
	)
		throw new DomainError(WithdrawalErrors.WITHDRAWAL_WEBHOOK_UNAUTHORIZED);
	await db.simpayWebhookInbox.createMany({
		data: { companyId, eventId: payload.eventId, payload },
		skipDuplicates: true,
	});
	await drainCanonicalWebhooks(db, client, companyId);
	return { ok: true };
}
export async function drainCanonicalWebhooks(db: PrismaInstance, client: SimpayClient, companyId?: string) {
	// Without a limit: events that never match a payment stay in the inbox and would fill it, holding back the rest.
	const rows = await db.simpayWebhookInbox.findMany({
		orderBy: { createdAt: "asc" },
		where: { processedAt: null, ...(companyId ? { companyId } : {}) },
	});
	for (const row of rows) {
		if (!Value.Check(Event, row.payload)) continue;
		const event = row.payload;
		if (event.kind === "payment.updated") {
			const attempt = event.requestId
				? await db.paymentAttempt.findFirst({ where: { companyId: row.companyId, id: event.requestId } })
				: null;
			if (!attempt || !event.transactionId) continue;
			const latest = await db.paymentAttempt.findFirst({
				orderBy: { createdAt: "desc" },
				where: { orderId: attempt.orderId },
			});
			if (latest?.id !== attempt.id) {
				await db.simpayWebhookInbox.update({ data: { processedAt: new Date() }, where: { id: row.id } });
				continue;
			}
			if (
				(attempt.providerTransactionId && attempt.providerTransactionId !== event.transactionId) ||
				(attempt.providerPaymentId &&
					event.paymentId &&
					attempt.providerPaymentId !== event.paymentId &&
					attempt.providerPaymentId !== event.transactionId)
			)
				continue;
			const reference = event.paymentId ?? event.transactionId;
			const payment = await db.payment.findFirst({
				where: { order: { companyId: row.companyId }, orderId: attempt.orderId },
			});
			if (!payment) continue; // Early callbacks remain durable until the HTTP response is linked.
			if (
				payment.simpayPaymentId &&
				payment.simpayPaymentId !== reference &&
				payment.simpayPaymentId !== event.transactionId
			)
				continue;
			await db.payment.update({ data: { simpayPaymentId: reference }, where: { id: payment.id } });
			await db.paymentAttempt.update({
				data: { providerPaymentId: reference, providerTransactionId: event.transactionId },
				where: { id: attempt.id },
			});
			let coproductionCents = 0;
			let sellerFeeCents = 0;
			let amounts: SimpayChargeAmounts = {};
			if (isApprovedSimpayStatus(event.status)) {
				// The frozen coproduction share must be stored with the confirmation; retry from the inbox if unavailable.
				const company = await db.company.findUnique({ select: { slug: true }, where: { id: row.companyId } });
				if (!company) continue;
				try {
					({ coproductionCents, sellerFeeCents, ...amounts } = await client.getPaymentStatus(reference, {
						externalMerchantId: row.companyId,
						integrationKey: simpayIntegrationKey(company.slug),
					}));
				} catch {
					continue;
				}
			}
			const result = await new ApplySimpayPaymentStatus(db).execute(
				reference,
				event.status,
				row.companyId,
				coproductionCents,
				sellerFeeCents,
				amounts,
			);
			if (result.status !== "pending")
				await db.paymentAttempt.update({
					data: { state: result.status === "confirmed" ? "confirmed" : "failed" },
					where: { id: attempt.id },
				});
		} else {
			if (!event.withdrawalId) continue;
			await new WithdrawalService(db, client).webhook({
				eventId: event.eventId,
				externalMerchantId: row.companyId,
				rejectionReason: event.rejectionReason ?? null,
				requestId: event.requestId ?? null,
				status: event.status,
				updatedAt: event.updatedAt,
				withdrawalId: event.withdrawalId,
			});
		}
		await db.simpayWebhookInbox.update({ data: { processedAt: new Date() }, where: { id: row.id } });
	}
}
