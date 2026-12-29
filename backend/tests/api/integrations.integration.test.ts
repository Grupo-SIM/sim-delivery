import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Api, type CallOptions, startApi } from "../support/api";
import * as create from "../support/factories";
import { prisma } from "../support/factories";
import { until } from "../support/server";
import { askPix, newBuyer, openShop, placeOrder, type Shop } from "../support/shop";
import { type SimIntPay, useSimIntPay } from "../support/simintpay";

/** Events SimIntPay signs with the secret of each company. */
let api: Api;
let shop: Shop;
let foreign: Shop;
let simintpay: SimIntPay;
beforeAll(async () => {
	api = await startApi({ company: { loyaltyEnabled: true } });
	simintpay = useSimIntPay(api, { buyerFeeCents: 99 });
	shop = await openShop(api.company, { cashbackPercent: 10, loyaltyEnabled: true });
	foreign = await openShop(await create.company());
}, 90_000);
afterAll(() => api?.stop());

const send = (event: CallOptions) =>
	api.visitor.call("POST /integrations/simintpay/{companyId}/events", event);
const stored = (id: string) =>
	prisma.order.findUniqueOrThrow({
		include: { cashbackLedger: true, payment: true, statusEvents: true },
		where: { id },
	});
const inbox = () => prisma.simpayWebhookInbox.count();
/** An order waiting for its PIX. */
async function waiting(place = shop) {
	const buyer = await newBuyer(api, {}, place.company);
	const order = await placeOrder(buyer, place);
	await askPix(buyer, place, order);
	return { buyer, charge: await simintpay.chargeOf(order), order };
}
const untouched = { payment: { status: "pending" }, status: "awaiting_payment" };

test("an approval confirms the order with what SimIntPay settled", async () => {
	const { charge, order } = await waiting();
	simintpay.sellerFeeCents = 30;
	const answer = await simintpay.settle(charge);
	simintpay.sellerFeeCents = 0;
	expect(answer).toMatchObject({ body: { ok: true }, status: 200 });
	expect(await stored(order.id)).toMatchObject({
		payment: { netAmountCents: 970, sellerFeeCents: 30, status: "confirmed", totalAmountCents: 1099 },
		status: "recebido",
	});
});

test("repeated events, together or later, confirm, reward and notify once", async () => {
	const { buyer, charge, order } = await waiting();
	charge.status = "COMPLETED";
	const event = simintpay.event(charge);
	// SimIntPay repeats the same event when it gets no answer, and may announce the same status again.
	const answers = await Promise.all([event, event, event, simintpay.event(charge)].map(send));
	answers.push(await send(event));
	expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200]);
	const owner = await api.as("owner");
	const done = await owner.call("PATCH /orders/{orderId}/status", {
		body: { status: "retirado" },
		params: { orderId: order.id },
	});
	expect(done.status).toBe(200);

	const { cashbackLedger, payment, statusEvents } = await stored(order.id);
	expect(payment!.status).toBe("confirmed");
	expect(statusEvents.filter(({ status }) => status === "recebido")).toHaveLength(1);
	expect(cashbackLedger.map(({ amount, type }) => ({ amount, type }))).toEqual([
		{ amount: 100, type: "accrual" },
	]);
	const { eventId } = JSON.parse(event.body);
	expect(await prisma.simpayWebhookInbox.count({ where: { eventId } })).toBe(1);
	const mails = () => api.backend.mail.mails.filter(({ to }) => to === buyer.user.email);
	// One for the payment and one for the end.
	await until("the emails", () => mails().length >= 2);
	expect(mails()).toHaveLength(2);
});

test("a refusal frees the order for another PIX, which an old event does not change", async () => {
	const { buyer, charge, order } = await waiting();
	await simintpay.settle(charge, "FAILED");
	expect(await stored(order.id)).toMatchObject({ payment: { status: "failed" }, status: "awaiting_payment" });
	await askPix(buyer, shop, order);
	const second = await simintpay.chargeOf(order);
	expect(second.paymentId).not.toBe(charge.paymentId);
	expect((await send(simintpay.event(charge, { status: "COMPLETED" }))).status).toBe(200);
	expect(await stored(order.id)).toMatchObject(untouched);
	await simintpay.settle(second);
	expect(await stored(order.id)).toMatchObject({ payment: { status: "confirmed" }, status: "recebido" });
});

test("what is not signed with the secret of the company is refused and not kept", async () => {
	const { charge, order } = await waiting();
	const { charge: theirs } = await waiting(foreign);
	// Only the event says so: with the charge itself approved, the store would find out by asking SimIntPay.
	const approval = (data: object = {}, secret?: string) =>
		simintpay.event(charge, { status: "COMPLETED", ...data }, secret);
	const { body, headers, params } = approval();
	const unknown = await create.company();
	const before = await inbox();
	const refused: CallOptions[] = [
		{ body, headers: { "content-type": "application/json" }, params },
		{ body, headers: { ...headers, "x-simintpay-signature": "0".repeat(64) }, params },
		{ body: body.replace("COMPLETED", "FAILED"), headers, params },
		approval({}, `webhook-secret-${theirs.companyId}`),
		// Signed by the company, but about another one.
		approval({ externalMerchantId: theirs.companyId }),
		approval({ platformId: "platform-of-someone-else" }),
		approval({ kind: "payment.invented" }),
		{ body, headers, params: { companyId: theirs.companyId } },
		{ body, headers, params: { companyId: unknown.id } },
	];
	for (const event of refused) expect((await send(event)).status).toBe(401);
	expect(await inbox()).toBe(before);
	expect(await stored(order.id)).toMatchObject(untouched);
});

test("a company cannot settle the payment of another with its own signature", async () => {
	const { charge: mine } = await waiting();
	const { charge: theirs, order } = await waiting(foreign);
	const { paymentId, key: requestId, transactionId } = theirs;
	const event = simintpay.event(mine, { paymentId, requestId, status: "COMPLETED", transactionId });
	expect((await send(event)).status).toBe(200);
	expect(await stored(order.id)).toMatchObject(untouched);
	await simintpay.settle(theirs);
	expect((await stored(order.id)).status).toBe("recebido");
});
