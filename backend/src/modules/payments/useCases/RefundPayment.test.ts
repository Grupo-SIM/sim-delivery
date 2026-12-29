import { describe, expect, it, mock } from "bun:test";
import { UpdateOrderStatus } from "@/modules/orders/useCases/UpdateOrderStatus";
import { PaymentProviderError } from "@/shared/infra/paymentProviderError";
import type { SimpayClient } from "@/shared/infra/simpay";
import type { PrismaInstance } from "@/shared/infra/sql";
import { DisabledWhatsAppProvider } from "@/shared/infra/whatsapp";
import { RefundPayment } from "./RefundPayment";

function makeWorld(paymentOverrides: Record<string, unknown> = {}) {
	const payment = {
		amount: 5000,
		id: "pay_1",
		refundedAmount: 0,
		simpayPaymentId: "simpay_1",
		status: "confirmed",
		...paymentOverrides,
	};
	const order = {
		cashbackCentsRedeemed: 300,
		company: {
			name: "Demo",
			orderStatusEmailTemplates: null,
			orderStatusWhatsAppTemplates: null,
			slug: "demo",
		},
		companyId: "cmp_1",
		customer: { notificationEmail: false, notificationWhatsApp: false, phone: null, user: null },
		customerId: "cust_1",
		deliveryMethod: "delivery",
		displayNumber: 1,
		id: "ord_1",
		items: [],
		loyaltyPointsRedeemed: 20,
		refundedCents: 0,
		status: "recebido",
		total: 5000,
		unit: { name: "Centro", slug: "centro" },
		unitId: "unit_1",
	};
	const refunds: Record<string, unknown>[] = [];
	const cashback: Record<string, unknown>[] = [];
	const loyalty: Record<string, unknown>[] = [];
	const ledger = (rows: Record<string, unknown>[], accrued: number) => ({
		aggregate: async () => ({ _sum: { amount: accrued } }),
		create: async ({ data }: { data: Record<string, unknown> }) => void rows.push(data),
	});
	const prisma = {
		$queryRaw: async () => [{ status: order.status }],
		$transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
		cashbackLedger: ledger(cashback, 250),
		inventoryReservation: { findMany: async () => [], updateMany: async () => ({ count: 0 }) },
		loyaltyLedger: ledger(loyalty, 50),
		order: {
			findFirst: async () => ({ ...order, payment: { ...payment } }),
			update: async ({ data }: { data: Record<string, unknown> }) => {
				const { refundedCents, ...rest } = data as { refundedCents?: { increment: number } };
				if (refundedCents) order.refundedCents += refundedCents.increment;
				Object.assign(order, rest);
				return { ...order };
			},
		},
		orderItem: { findMany: async () => [] },
		orderStatusEvent: { create: async () => ({ id: "event_1" }) },
		payment: {
			updateMany: async ({ data, where }: { data: object; where: { refundedAmount: number } }) => {
				if (payment.refundedAmount !== where.refundedAmount) return { count: 0 };
				Object.assign(payment, data);
				return { count: 1 };
			},
		},
		refund: {
			create: async ({ data }: { data: Record<string, unknown> }) => {
				const row = { externalId: null, ...data, createdAt: new Date(), id: `ref_${refunds.length + 1}` };
				refunds.push(row);
				return row;
			},
		},
	} as unknown as PrismaInstance;
	const refundPayment = mock(async () => ({ externalId: "tx_1" }));
	const refund = new RefundPayment(prisma, { refundPayment } as unknown as SimpayClient);
	const updateStatus = new UpdateOrderStatus(prisma, new DisabledWhatsAppProvider(), refund);
	return { cashback, loyalty, order, payment, refund, refundPayment, refunds, updateStatus };
}

describe("Cancelling a paid order", () => {
	it("refunds everything paid online and reverses cashback and points", async () => {
		const { cashback, loyalty, order, payment, refundPayment, refunds, updateStatus } = makeWorld();
		await updateStatus.execute(
			"cmp_1",
			"ord_1",
			{ cancelReason: "Desistiu", status: "cancelado" },
			"owner",
			"user_1",
		);

		expect(refundPayment).toHaveBeenCalledWith(
			{ externalMerchantId: "cmp_1", integrationKey: "sim-delivery_demo" },
			"simpay_1",
			{ amountCents: 5000, reason: "Desistiu" },
		);
		expect(order).toMatchObject({ refundedCents: 5000, status: "cancelado" });
		expect(payment).toMatchObject({ refundedAmount: 5000, status: "refunded" });
		expect(refunds).toMatchObject([
			{ externalId: "tx_1", method: "gateway", status: "completed", userId: "user_1" },
		]);
		expect(cashback.map(row => row.amount)).toEqual([-250, 300]);
		expect(loyalty.map(row => row.amount)).toEqual([-50, 20]);
	});

	it("refunds only what is left of a partially refunded payment", async () => {
		const { payment, refundPayment, updateStatus } = makeWorld({
			refundedAmount: 2000,
			status: "partially_refunded",
		});
		await updateStatus.execute("cmp_1", "ord_1", { status: "cancelado" });
		expect(refundPayment).toHaveBeenCalledWith(expect.anything(), "simpay_1", {
			amountCents: 3000,
			reason: undefined,
		});
		expect(payment.status).toBe("refunded");
	});

	it("keeps the order and records the failure when the gateway refuses, then accepts a retry", async () => {
		const { order, payment, refundPayment, refunds, updateStatus } = makeWorld();
		refundPayment.mockRejectedValueOnce(new PaymentProviderError("Simpay", "Saldo insuficiente", 400));
		await expect(updateStatus.execute("cmp_1", "ord_1", { status: "cancelado" })).rejects.toMatchObject({
			description: "Saldo insuficiente",
			message: "REFUND_FAILED",
		});
		expect(order).toMatchObject({ refundedCents: 0, status: "recebido" });
		expect(payment.status).toBe("confirmed");
		expect(refunds).toMatchObject([{ status: "failed" }]);

		await updateStatus.execute("cmp_1", "ord_1", { status: "cancelado" });
		expect(order.status).toBe("cancelado");
	});

	it("honours the refund chosen by staff", async () => {
		const { cashback, payment, refundPayment, updateStatus } = makeWorld();
		await updateStatus.execute("cmp_1", "ord_1", {
			refund: { amount: 1000, method: "manual" },
			status: "cancelado",
		});
		expect(refundPayment).not.toHaveBeenCalled();
		expect(payment).toMatchObject({ refundedAmount: 1000, status: "partially_refunded" });
		expect(cashback).toEqual([]);
	});

	it("does not refund unpaid, refunded or already cancelled orders", async () => {
		for (const status of ["pending", "failed", "refunded"]) {
			const { order, refunds, updateStatus } = makeWorld({ status });
			await updateStatus.execute("cmp_1", "ord_1", { status: "cancelado" });
			expect(order.status).toBe("cancelado");
			expect(refunds).toEqual([]);
		}
		const cancelled = makeWorld();
		cancelled.order.status = "cancelado";
		await cancelled.updateStatus.execute("cmp_1", "ord_1", { status: "cancelado" });
		expect(cancelled.refunds).toEqual([]);
	});
});

describe("Reopening a cancelled order", () => {
	it("is refused once the payment was refunded in full", async () => {
		const { order, updateStatus } = makeWorld();
		await updateStatus.execute("cmp_1", "ord_1", { status: "cancelado" });
		await expect(updateStatus.execute("cmp_1", "ord_1", { status: "em_preparo" })).rejects.toThrow(
			"ORDER_REFUNDED",
		);
		expect(order.status).toBe("cancelado");
	});
});

describe("RefundPayment", () => {
	it("refuses amounts above the balance and gateway refunds without a gateway charge", async () => {
		await expect(
			makeWorld().refund.execute(null, "ord_1", { amount: 5001, method: "manual" }),
		).rejects.toThrow("REFUND_EXCEEDS_PAYMENT");
		await expect(
			makeWorld({ simpayPaymentId: null }).refund.execute("cmp_1", "ord_1", { method: "gateway" }),
		).rejects.toThrow("PAYMENT_NOT_REFUNDABLE");
	});

	it("counts simultaneous refunds once", async () => {
		const { order, refund, refunds } = makeWorld();
		const results = await Promise.allSettled([
			refund.execute("cmp_1", "ord_1", { method: "gateway" }),
			refund.execute("cmp_1", "ord_1", { method: "gateway" }),
		]);
		expect(results.filter(result => result.status === "rejected")).toHaveLength(1);
		expect(refunds).toHaveLength(1);
		expect(order.refundedCents).toBe(5000);
	});
});
