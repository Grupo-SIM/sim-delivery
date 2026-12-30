import type { PrismaInstance } from "@/shared/infra/sql";

type Transaction = Parameters<Parameters<PrismaInstance["$transaction"]>[0]>[0];

export interface CreditedOrder {
	cashbackCentsRedeemed: number;
	customerId: string;
	id: string;
	loyaltyPointsRedeemed: number;
}

/**
 * Makes the order's credit ledger match a cancelled/refunded order: reverses whatever was accrued
 * and returns what was redeemed. Running it again changes nothing, so cancellation and a later
 * successful refund can both call it.
 */
export async function reverseOrderCredits(tx: Transaction, order: CreditedOrder) {
	const entry = { customerId: order.customerId, orderId: order.id, type: "reversal" };
	const redeemedCashback = order.cashbackCentsRedeemed ?? 0;
	const redeemedLoyalty = order.loyaltyPointsRedeemed ?? 0;
	const [cashback, loyalty] = await Promise.all([
		Promise.all([
			tx.cashbackLedger.aggregate({ _sum: { amount: true }, where: { orderId: order.id, type: "accrual" } }),
			tx.cashbackLedger.aggregate({
				_sum: { amount: true },
				where: { amount: { lt: 0 }, orderId: order.id, type: "reversal" },
			}),
			tx.cashbackLedger.aggregate({
				_sum: { amount: true },
				where: { amount: { gt: 0 }, orderId: order.id, type: "reversal" },
			}),
		]),
		Promise.all([
			tx.loyaltyLedger.aggregate({ _sum: { amount: true }, where: { orderId: order.id, type: "earn" } }),
			tx.loyaltyLedger.aggregate({
				_sum: { amount: true },
				where: { amount: { lt: 0 }, orderId: order.id, type: "reversal" },
			}),
			tx.loyaltyLedger.aggregate({
				_sum: { amount: true },
				where: { amount: { gt: 0 }, orderId: order.id, type: "reversal" },
			}),
		]),
	]);
	const missing = (accrued: number, reversed: number, redeemed: number, returned: number) => {
		const reverseAccrued = Math.max(0, accrued + reversed);
		const returnRedeemed = Math.max(0, redeemed - returned);
		return [...(reverseAccrued ? [-reverseAccrued] : []), ...(returnRedeemed ? [returnRedeemed] : [])];
	};
	const cashbackAmounts = missing(
		cashback[0]._sum.amount ?? 0,
		cashback[1]._sum.amount ?? 0,
		redeemedCashback,
		cashback[2]._sum.amount ?? 0,
	);
	const loyaltyAmounts = missing(
		loyalty[0]._sum.amount ?? 0,
		loyalty[1]._sum.amount ?? 0,
		redeemedLoyalty,
		loyalty[2]._sum.amount ?? 0,
	);
	if (cashbackAmounts.length)
		await tx.cashbackLedger.createMany({ data: cashbackAmounts.map(amount => ({ ...entry, amount })) });
	if (loyaltyAmounts.length)
		await tx.loyaltyLedger.createMany({ data: loyaltyAmounts.map(amount => ({ ...entry, amount })) });
}

/** Returns the coupon use once across cancellations and refunds. */
export async function returnOrderCoupon(
	tx: Transaction,
	order: { couponId: string | null; couponReturnedAt?: Date | null; id: string },
) {
	if (!order.couponId || order.couponReturnedAt) return;
	const claimed = await tx.order.updateMany({
		data: { couponReturnedAt: new Date() },
		where: { couponId: { not: null }, couponReturnedAt: null, id: order.id },
	});
	if (claimed.count === 0) return;
	await tx.coupon.updateMany({
		data: { usedCount: { decrement: 1 } },
		where: { id: order.couponId, usedCount: { gt: 0 } },
	});
}

/** Credits an order once when it reaches a concluded status. */
export async function accrueOrderRewards(
	tx: Transaction,
	order: {
		buyerFeeTotalCents: number;
		customerId: string;
		id: string;
		total: number;
	},
	unit: { cashbackPercent: number; loyaltyEnabled: boolean; loyaltyPointsRate: number },
	company: { loyaltyEnabled: boolean },
) {
	if (!company.loyaltyEnabled || !unit.loyaltyEnabled) return;
	const commercialTotal = Math.max(0, order.total - order.buyerFeeTotalCents);
	const cashback = Math.floor((commercialTotal * unit.cashbackPercent) / 100);
	const points = Math.floor((commercialTotal * unit.loyaltyPointsRate) / 100);
	if (cashback > 0) {
		const existing = await tx.cashbackLedger.findFirst({ where: { orderId: order.id, type: "accrual" } });
		if (!existing)
			await tx.cashbackLedger.create({
				data: { amount: cashback, customerId: order.customerId, orderId: order.id, type: "accrual" },
			});
	}
	if (points > 0) {
		const existing = await tx.loyaltyLedger.findFirst({ where: { orderId: order.id, type: "earn" } });
		if (!existing)
			await tx.loyaltyLedger.create({
				data: { amount: points, customerId: order.customerId, orderId: order.id, type: "earn" },
			});
	}
}
