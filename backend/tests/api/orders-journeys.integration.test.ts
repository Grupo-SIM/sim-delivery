import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Api, type Caller, startApi } from "../support/api";
import * as create from "../support/factories";
import { prisma } from "../support/factories";
import { newBuyer, openShop } from "../support/shop";
import { type SimIntPay, useSimIntPay } from "../support/simintpay";

/** The whole path of an order through the routes the screens use, from the cart to the end. */
const FEE = 99;
let api: Api;
let simintpay: SimIntPay;
beforeAll(async () => {
	api = await startApi({ company: { loyaltyEnabled: true } });
	simintpay = useSimIntPay(api, { buyerFeeCents: FEE });
}, 90_000);
afterAll(() => api?.stop());

/** Answer of a call that has to work. */
async function ok({ call }: Pick<Caller, "call">, ...request: Parameters<Caller["call"]>) {
	const { body, status } = await call(...request);
	if (status !== 200) throw new Error(`${request[0]} answered ${status}: ${JSON.stringify(body)}`);
	return body;
}

/** A unit that gives 10% back, and a customer with R$ 5,00 of cashback from an earlier order. */
async function scene() {
	const shop = await openShop(
		api.company,
		{ cashbackPercent: 10, deliveryFee: 500, loyaltyEnabled: true },
		{ stock: 5 },
	);
	const buyer = await newBuyer(api);
	const { id: orderId } = await create.order(
		{ customer: buyer.customer, unit: await create.unit(api.company) },
		{ status: "entregue" },
	);
	await prisma.cashbackLedger.create({
		data: { amount: 500, customerId: buyer.customer.id, orderId, type: "accrual" },
	});
	const { slug } = api.company;
	return {
		buyer,
		cashback: async () => (await ok(buyer, "GET /cashback/me", { query: { slug } })).balanceCents,
		orderRow: (id: string) =>
			prisma.order.findUniqueOrThrow({ include: { payment: { include: { refunds: true } } }, where: { id } }),
		shop,
		slug,
	};
}

test("cart, coupon, cashback, delivery, fees, PIX, stock, kitchen and courier", async () => {
	const { buyer, cashback, orderRow, shop, slug } = await scene();
	const { unit, unitProductId } = shop;
	const items = [{ quantity: 3, unitProductId }];

	// The cart: R$ 30,00 in products, 10% off, R$ 2,00 of cashback, R$ 5,00 of delivery and R$ 0,99 of fees.
	const { code, id: couponId } = await create.coupon(api.company);
	const coupon = await ok(api.visitor, "POST /public/coupons/validate", {
		body: { code, orderSubtotal: 3000, slug, unitId: unit.id },
	});
	const freight = await ok(api.visitor, "POST /public/freight/simulate", {
		body: { slug, unitId: unit.id },
	});
	expect(await cashback()).toBe(500);
	const redeemCashbackCents = 200;
	const quote = await ok(api.visitor, "POST /orders/fees/quote", {
		body: {
			deliveryFeeCents: freight.deliveryFee,
			discountCents: coupon.discountCents + redeemCashbackCents,
			items,
			slug,
			unitSlug: unit.slug,
		},
	});
	expect(quote.totalAmountCents).toBe(3000 - 300 - 200 + 500 + FEE);

	const order = await ok(buyer, "POST /orders", {
		body: shop.body({
			addressId: buyer.address.id,
			couponCode: code,
			deliveryMethod: "delivery",
			items,
			redeemCashbackCents,
		}),
	});
	expect(order).toMatchObject({
		buyerFeeTotalCents: FEE,
		cashbackCentsRedeemed: 200,
		deliveryFee: 500,
		discountCents: 300,
		status: "awaiting_payment",
		total: quote.totalAmountCents,
	});
	expect(await shop.stock()).toBe(2);
	expect(await cashback()).toBe(300);
	expect((await prisma.coupon.findUniqueOrThrow({ where: { id: couponId } })).usedCount).toBe(1);

	const pix = await ok(buyer, "POST /payments/pix", { body: { orderId: order.id, slug } });
	expect(pix.amount).toBe(order.total);
	const params = { token: pix.token };
	expect(await ok(buyer, "GET /payments/status/{token}", { params })).toEqual({ status: "pending" });
	expect((await orderRow(order.id)).status).toBe("awaiting_payment");

	const charge = await simintpay.chargeOf(order);
	expect(charge).toMatchObject({
		body: { amountCents: order.total - FEE, deliveryAmountCents: 500, itemsAmountCents: 2500 },
		companyId: api.company.id,
	});
	expect((await simintpay.settle(charge)).body).toEqual({ ok: true });
	expect(await ok(buyer, "GET /payments/status/{token}", { params })).toEqual({ status: "confirmed" });
	expect((await orderRow(order.id)).status).toBe("recebido");

	const kitchen = await api.as("kitchen", { units: [unit] });
	expect(await ok(kitchen, "GET /orders", { query: { unitId: unit.id } })).toMatchObject([
		{ address: { addressLine: buyer.address.addressLine }, couponCode: code, id: order.id },
	]);
	for (const status of ["em_preparo", "pronto"])
		await ok(kitchen, "PATCH /orders/{orderId}/status", { body: { status }, params: { orderId: order.id } });

	const courier = await api.as("courier", { units: [unit] });
	const attendant = await api.as("attendant", { units: [unit] });
	const delivery = await ok(attendant, "POST /deliveries", {
		body: { courierId: courier.user.id, orderId: order.id },
	});
	for (const [status, expected] of [
		["aceita", "pronto"],
		["a_caminho", "saiu_para_entrega"],
		["entregue", "entregue"],
	]) {
		await ok(courier, "PATCH /deliveries/{deliveryId}/status", {
			body: { status },
			params: { deliveryId: delivery.id },
		});
		expect((await orderRow(order.id)).status).toBe(expected!);
	}
	const tracked = await ok(buyer, "GET /orders/{orderId}/track", {
		params: { orderId: order.id },
		query: { slug },
	});
	expect(tracked).toMatchObject({ status: "entregue", total: order.total });

	// Once: 10% of what was paid without the fees.
	expect(await cashback()).toBe(300 + (order.total - FEE) / 10);
	expect(await shop.stock()).toBe(2);
	expect(charge).toMatchObject({ refundedCents: 0, status: "COMPLETED" });
	expect(simintpay.charges.filter(({ key }) => key === charge.key)).toHaveLength(1);
});

test("a paid order is cancelled: the first refund is refused and the next one returns the money once", async () => {
	const { buyer, cashback, orderRow, shop, slug } = await scene();
	const order = await ok(buyer, "POST /orders", { body: shop.body({ redeemCashbackCents: 200 }) });
	await ok(buyer, "POST /payments/pix", { body: { orderId: order.id, slug } });
	const charge = await simintpay.chargeOf(order);
	await simintpay.settle(charge);
	expect(await orderRow(order.id)).toMatchObject({ payment: { status: "confirmed" }, status: "recebido" });
	expect(await shop.stock()).toBe(4);

	const owner = await api.as("owner");
	const cancel = () =>
		owner.call("PATCH /orders/{orderId}/status", {
			body: { cancelReason: "Sem suco", status: "cancelado" },
			params: { orderId: order.id },
		});
	simintpay.refusesRefunds = true;
	// Whether the order is cancelled anyway is decision 4 of plan 0022, still open: only the money is checked here.
	await cancel();
	simintpay.refusesRefunds = false;
	const refused = await orderRow(order.id);
	expect(refused).toMatchObject({
		payment: { refundedAmount: 0, refunds: [{ status: "failed" }], status: "confirmed" },
		refundedCents: 0,
	});
	expect(charge.refundedCents).toBe(0);

	expect(
		await ok(owner, "POST /payments/{orderId}/refund", {
			body: { method: "gateway", reason: "Sem suco" },
			params: { orderId: order.id },
		}),
	).toMatchObject({ amount: order.total, status: "completed" });
	expect((await cancel()).status).toBe(200);

	const cancelled = await orderRow(order.id);
	expect(cancelled).toMatchObject({
		payment: { refundedAmount: order.total, status: "refunded" },
		refundedCents: order.total,
		status: "cancelado",
	});
	expect(cancelled.payment!.refunds.map(({ status }) => status).sort()).toEqual(["completed", "failed"]);
	expect(charge.refundedCents).toBe(order.total);
	// What the order used came back and what it gave was taken; nothing had been prepared.
	expect(await cashback()).toBe(500);
	expect(await shop.stock()).toBe(5);
});
