import { randomUUID } from "node:crypto";
import { resolveMetaTracking } from "@/shared/resolve-meta-tracking";
import { decryptSimpaySecret } from "./simpay-secrets";
import type { PrismaInstance } from "./sql";

const leaseMs = 120_000;
const maxAgeMs = 7 * 24 * 60 * 60_000;
const maxAttempts = 60;
const concurrency = 5;
const maxBackoffMs = 5 * 60_000;

/** Payloads and credentials never enter logs or error messages. */
export class MetaCapiWorker {
	constructor(
		private readonly prisma: PrismaInstance,
		private readonly send: typeof fetch = fetch,
	) {}

	async execute(now = new Date()): Promise<number> {
		await this.prisma.marketingEvent.updateMany({
			data: { failedAt: now, lastError: "event_expired", payload: {} },
			where: { eventTime: { lte: new Date(now.getTime() - maxAgeMs) }, failedAt: null, sentAt: null },
		});
		// Bound retention of matching identifiers, whether delivery succeeded or failed.
		await this.prisma.marketingEvent.updateMany({
			data: { payload: {} },
			where: { createdAt: { lt: new Date(now.getTime() - maxAgeMs) } },
		});
		await this.prisma.order.updateMany({
			data: { marketingAttribution: {} },
			where: { createdAt: { lt: new Date(now.getTime() - maxAgeMs) } },
		});
		const candidates = await this.prisma.marketingEvent.findMany({
			orderBy: { nextRetryAt: "asc" },
			take: 25,
			where: {
				AND: [
					{
						OR: [
							{ order: { unit: { metaPixelId: { not: null } } } },
							{ company: { metaPixelId: { not: null } } },
						],
					},
					{
						OR: [
							{ order: { unit: { metaCapiToken: { not: null } } } },
							{ company: { metaCapiToken: { not: null } } },
						],
					},
					{ OR: [{ lockedAt: null }, { lockedAt: { lt: new Date(now.getTime() - leaseMs) } }] },
				],
				failedAt: null,
				nextRetryAt: { lte: now },
				sentAt: null,
			},
		});
		let delivered = 0;
		for (let i = 0; i < candidates.length; i += concurrency) {
			const results = await Promise.all(
				candidates.slice(i, i + concurrency).map(event => this.deliver(event, now)),
			);
			delivered += results.filter(Boolean).length;
		}
		return delivered;
	}

	private async deliver(
		event: Awaited<ReturnType<PrismaInstance["marketingEvent"]["findMany"]>>[number],
		now: Date,
	): Promise<boolean> {
		{
			const lockToken = randomUUID();
			const claim = await this.prisma.marketingEvent.updateMany({
				data: { attempts: { increment: 1 }, lockedAt: new Date(), lockToken },
				where: {
					attempts: event.attempts,
					failedAt: null,
					id: event.id,
					nextRetryAt: { lte: now },
					OR: [{ lockedAt: null }, { lockedAt: { lt: new Date(now.getTime() - leaseMs) } }],
					sentAt: null,
				},
			});
			if (!claim.count) return false;
			let error = "transport_error";
			let permanent = false;
			let success = false;
			try {
				const order = await this.prisma.order.findUniqueOrThrow({
					select: {
						company: { select: { metaCapiToken: true, metaPixelId: true } },
						unit: { select: { metaCapiToken: true, metaPixelId: true } },
					},
					where: { id: event.orderId },
				});
				const tracking = resolveMetaTracking(order.company, order.unit);
				if (!tracking.metaCapiToken || !tracking.metaPixelId || !/^\d+$/.test(tracking.metaPixelId)) {
					error = "configuration_missing";
				} else {
					const response = await this.send(
						`https://graph.facebook.com/v22.0/${tracking.metaPixelId}/events`,
						{
							body: JSON.stringify({
								access_token: decryptSimpaySecret(tracking.metaCapiToken),
								data: [event.payload],
								...(process.env.META_CAPI_TEST_EVENT_CODE
									? { test_event_code: process.env.META_CAPI_TEST_EVENT_CODE }
									: {}),
							}),
							headers: { "Content-Type": "application/json" },
							method: "POST",
							signal: AbortSignal.timeout(15_000),
						},
					);
					const result = (await response.json().catch(() => null)) as {
						events_received?: number;
						error?: { code?: number; is_transient?: boolean };
					} | null;
					success = response.ok && result?.events_received === 1;
					permanent =
						!success &&
						response.status >= 400 &&
						response.status < 500 &&
						response.status !== 429 &&
						!result?.error?.is_transient;
					error = `meta_http_${response.status}${typeof result?.error?.code === "number" ? `_code_${result.error.code}` : ""}`;
				}
			} catch {
				/* Preserve only a non-sensitive failure category. */
			}
			const attempts = event.attempts + 1;
			await this.prisma.marketingEvent.updateMany({
				data: success
					? { lastError: null, lockedAt: null, lockToken: null, payload: {}, sentAt: now }
					: {
							failedAt: permanent || attempts >= maxAttempts ? now : null,
							lastError: error,
							lockedAt: null,
							lockToken: null,
							nextRetryAt: new Date(
								now.getTime() +
									Math.min(maxBackoffMs, 30_000 * 2 ** (attempts - 1)) +
									Math.floor(Math.random() * 10_000),
							),
						},
				where: { id: event.id, lockToken },
			});
			return success;
		}
	}
}

export function startMetaCapiWorker(prisma: PrismaInstance) {
	if (process.env.META_CAPI_ENABLED === "false") return;
	const worker = new MetaCapiWorker(prisma);
	let running = false;
	const run = async () => {
		if (running) return;
		running = true;
		try {
			await worker.execute();
		} catch {
			console.error("Meta CAPI worker failed");
		} finally {
			running = false;
		}
	};
	const timer = setInterval(() => void run(), 30_000);
	timer.unref();
	void run();
	return () => clearInterval(timer);
}
