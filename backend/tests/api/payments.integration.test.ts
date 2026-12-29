import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Api, type Caller, startApi } from "../support/api";
import { listen } from "../support/events";
import * as create from "../support/factories";
import { cpf, prisma } from "../support/factories";
import { askPix, type Buyer, newBuyer, openShop, placeOrder, type Shop } from "../support/shop";
import { type SimIntPay, useSimIntPay } from "../support/simintpay";

const FEE = 99;
const TOTAL = 1000 + FEE;
const LEGACY_SECRET = "legacy-webhook-secret-with-32-characters";

let api: Api;
let shop: Shop;
let foreign: Shop;
let simintpay: SimIntPay;
beforeAll(async () => {
	api = await startApi({ variables: { SIMPAY_WEBHOOK_SECRET: LEGACY_SECRET } });
	simintpay = useSimIntPay(api, { buyerFeeCents: FEE });
	shop = await openShop(api.company);
	foreign = await openShop(await create.company());
}, 90_000);
afterAll(() => api?.stop());

const stored = (id: string) =>
	prisma.order.findUniqueOrThrow({
		include: { payment: { include: { refunds: true } }, statusEvents: true },
		where: { id },
	});
const chargesOf = async ({ id }: { id: string }) => {
	const attempts = await prisma.paymentAttempt.findMany({ where: { orderId: id } });
	return simintpay.charges.filter(({ key }) => attempts.some(attempt => attempt.id === key));
};
/** A new customer with an unpaid order. */
async function unpaid(place = shop, data: Parameters<typeof newBuyer>[1] = {}) {
	const buyer = await newBuyer(api, data, place.company);
	return { buyer, order: await placeOrder(buyer, place) };
}
/** A new customer whose order was paid by PIX. */
async function paid(place = shop) {
	const { buyer, order } = await unpaid(place);
	const { token } = await askPix(buyer, place, order);
	const charge = await simintpay.chargeOf(order);
	await simintpay.settle(charge);
	return { buyer, charge, order, token };
}
const refusal = (error: string, status: number) => ({ body: { error }, status });

describe("POST /payments/pix", () => {
	const pix = "POST /payments/pix";
	const body = (orderId: string, data: object = {}) => ({ orderId, slug: api.company.slug, ...data });

	test("charges the order in the wallet of the store and answers the code", async () => {
		const { buyer, order } = await unpaid();
		const answer = await buyer.call(pix, { body: body(order.id) });
		expect(answer.status).toBe(200);
		const charge = await simintpay.chargeOf(order);
		expect(charge).toMatchObject({
			amountCents: TOTAL,
			body: {
				amountCents: 1000,
				customer: { document: buyer.customer.cpf, email: buyer.user.email },
				expectedTotalCents: TOTAL,
				merchantDocument: shop.unit.cnpj,
				paymentMethod: "PIX",
			},
			companyId: api.company.id,
		});
		expect(answer.body).toMatchObject({
			amount: TOTAL,
			pixContent: `copia-e-cola-${charge.paymentId}`,
		});
		expect(await stored(order.id)).toMatchObject({
			payment: { amount: TOTAL, method: "pix", simpayPaymentId: charge.paymentId, status: "pending" },
			status: "awaiting_payment",
		});
	});

	test("coming back shows the same code, and asking twice at once charges once", async () => {
		const { buyer, order } = await unpaid();
		const first = await askPix(buyer, shop, order);
		expect(await askPix(buyer, shop, order)).toEqual(first);
		expect(await chargesOf(order)).toHaveLength(1);

		const other = await unpaid();
		const answers = await Promise.all(
			Array.from({ length: 4 }, () => other.buyer.call(pix, { body: body(other.order.id) })),
		);
		expect(answers.some(({ status }) => status === 200)).toBe(true);
		expect(answers.filter(({ status }) => status !== 200 && status !== 409)).toEqual([]);
		expect(await chargesOf(other.order)).toHaveLength(1);
		expect(await prisma.payment.count({ where: { orderId: other.order.id } })).toBe(1);
	});

	test("the document may come with the payment, and stays for the next ones", async () => {
		const { buyer, order } = await unpaid(shop, { cpf: null });
		expect(await buyer.call(pix, { body: body(order.id) })).toMatchObject(refusal("DOCUMENT_REQUIRED", 400));
		expect(await buyer.call(pix, { body: body(order.id, { cpf: "11111111111" }) })).toMatchObject(
			refusal("INVALID_DOCUMENT", 422),
		);
		expect(await chargesOf(order)).toEqual([]);
		const document = cpf();
		expect((await buyer.call(pix, { body: body(order.id, { cpf: document }) })).status).toBe(200);
		const { id } = buyer.customer;
		expect((await prisma.customer.findUniqueOrThrow({ where: { id } })).cpf).toBe(document);
	});

	test("the order of another customer, store or status is not charged", async () => {
		const { buyer } = await unpaid();
		const { order: theirs } = await unpaid();
		const elsewhere = await placeOrder(buyer, foreign);
		const { order: settled, buyer: payer } = await paid();
		const cases: [Pick<Caller, "call">, string, ReturnType<typeof refusal>][] = [
			[buyer, theirs.id, refusal("UNAUTHORIZED_ORDER", 403)],
			[buyer, elsewhere.id, refusal("UNAUTHORIZED_ORDER", 403)],
			[buyer, "nenhum", refusal("ORDER_NOT_FOUND", 404)],
			[payer, settled.id, refusal("ORDER_NOT_PAYABLE", 409)],
		];
		const before = simintpay.charges.length;
		for (const [caller, id, expected] of cases)
			expect(await caller.call(pix, { body: body(id) })).toMatchObject(expected);
		expect((await api.visitor.call(pix, { body: body(theirs.id) })).status).toBe(401);
		expect((await buyer.call(pix, { body: { orderId: theirs.id } })).status).toBe(422);
		expect(simintpay.charges).toHaveLength(before);
		expect((await stored(theirs.id)).payment).toBeNull();
	});

	test("when the price moved, the order takes the new total and waits for the customer to confirm", async () => {
		const { buyer, order } = await unpaid();
		simintpay.buyerFeeCents = FEE + 50;
		const answer = await buyer.call(pix, { body: body(order.id) });
		expect(answer).toMatchObject(refusal("PRICE_CHANGED", 409));
		expect(await stored(order.id)).toMatchObject({ payment: null, total: TOTAL + 50 });
		const confirmed = await askPix(buyer, shop, order);
		simintpay.buyerFeeCents = FEE;
		expect(confirmed.amount).toBe(TOTAL + 50);
	});
});

describe("POST /payments/card", () => {
	const post = "POST /payments/card";
	const card = {
		cvv: "123",
		expMonth: 12,
		expYear: 2030,
		holderName: "Ana Souza",
		number: "4111111111111111",
	};
	const pay = (caller: Pick<Caller, "call">, orderId: string, data: object = {}) =>
		caller.call(post, { body: { card, holderCpf: cpf(), orderId, slug: api.company.slug, ...data } });

	test("an approved card confirms the order; it is saved only when asked and never with its number", async () => {
		const { buyer, order } = await unpaid();
		const holderCpf = cpf();
		const { body, status } = await pay(buyer, order.id, { holderCpf });
		expect(status).toBe(200);
		expect(body.status).toBe("confirmed");
		expect(await stored(order.id)).toMatchObject({
			payment: { amount: TOTAL, method: "credit_card", status: "confirmed" },
			status: "recebido",
		});
		expect((await simintpay.chargeOf(order)).body).toMatchObject({
			card: { holderName: "Ana Souza", token: "token-of-1111" },
			customer: { document: holderCpf },
		});
		const cards = () => prisma.savedCard.findMany({ where: { customerId: buyer.customer.id } });
		expect(await cards()).toEqual([]);

		const next = await placeOrder(buyer, shop);
		await pay(buyer, next.id, { cardNickname: "Meu cartão", saveCard: true });
		const saved = await cards();
		expect(saved).toMatchObject([{ isDefault: true, last4: "1111", nickname: "Meu cartão" }]);
		expect(JSON.stringify(saved)).not.toContain(card.number);

		const last = await placeOrder(buyer, shop);
		const again = await pay(buyer, last.id, { card: undefined, savedCardId: saved[0]!.id });
		expect(again.body.status).toBe("confirmed");
	});

	test("a declined card leaves the order waiting for another one", async () => {
		const { buyer, order } = await unpaid();
		simintpay.cardStatus = "FAILED";
		const declined = await pay(buyer, order.id);
		simintpay.cardStatus = "COMPLETED";
		expect(declined).toMatchObject(refusal("CARD_DECLINED", 422));
		expect(await stored(order.id)).toMatchObject({ payment: null, status: "awaiting_payment" });
		expect((await pay(buyer, order.id)).body.status).toBe("confirmed");
	});

	test("paying by card cancels the PIX that was waiting", async () => {
		const { buyer, order } = await unpaid();
		await askPix(buyer, shop, order);
		const pix = await simintpay.chargeOf(order);
		expect((await pay(buyer, order.id)).body.status).toBe("confirmed");
		expect(pix.status).toBe("CANCELED");
		expect(await stored(order.id)).toMatchObject({ payment: { method: "credit_card" }, status: "recebido" });
	});

	test("an incomplete card, or one saved by another customer, is not charged", async () => {
		const { buyer, order } = await unpaid();
		const { id: theirs } = await savedCard(await newBuyer(api));
		const cases: [object, number][] = [
			[{ card: { ...card, cvv: "1" } }, 422],
			[{ card: { ...card, expMonth: 13 } }, 422],
			[{ holderCpf: "123" }, 422],
			[{ card: undefined }, 400],
			[{ card: undefined, savedCardId: theirs }, 404],
			[{ replaceSavedCardId: theirs, saveCard: true }, 404],
		];
		for (const [data, status] of cases) expect((await pay(buyer, order.id, data)).status).toBe(status);
		expect(await chargesOf(order)).toEqual([]);
		expect((await stored(order.id)).status).toBe("awaiting_payment");
	});

	test("the order of another customer or store is not charged", async () => {
		const { buyer } = await unpaid();
		const { order: theirs } = await unpaid();
		const elsewhere = await placeOrder(buyer, foreign);
		for (const { id } of [theirs, elsewhere])
			expect(await pay(buyer, id)).toMatchObject(refusal("UNAUTHORIZED_ORDER", 403));
		expect((await pay(api.visitor, theirs.id)).status).toBe(401);
		for (const order of [theirs, elsewhere]) expect(await chargesOf(order)).toEqual([]);
	});
});

function savedCard({ customer }: Pick<Buyer, "customer">, data: object = {}) {
	return prisma.savedCard.create({
		data: {
			bin: "411111",
			brand: "visa",
			cardToken: "secret-token",
			customerId: customer.id,
			expiryMonth: "12",
			expiryYear: "2030",
			holderDocument: cpf(),
			holderName: "Ana Souza",
			last4: "1111",
			...data,
		},
	});
}

describe("saved cards", () => {
	const list = "GET /payments/cards";
	const remove = "DELETE /payments/cards/{cardId}";

	test("the customer sees the own cards in the store, the default first and without the token", async () => {
		const buyer = await newBuyer(api);
		const common = await savedCard(buyer);
		const main = await savedCard(buyer, { isDefault: true, nickname: "Principal" });
		await savedCard(await newBuyer(api));
		const { id: customerId } = await create.customer(foreign.company, { userId: buyer.user.id });
		const elsewhere = await savedCard(buyer, { customerId });
		const cards = async (slug: string) => (await buyer.call(list, { query: { slug } })).body;
		const mine = await cards(api.company.slug);
		expect(mine.map(({ id }: { id: string }) => id)).toEqual([main.id, common.id]);
		expect(mine[0]).toMatchObject({ isDefault: true, last4: "1111", nickname: "Principal" });
		expect(JSON.stringify(mine)).not.toContain("secret-token");
		expect(await cards(foreign.company.slug)).toMatchObject([{ id: elsewhere.id }]);
	});

	test("the customer deletes only the own cards", async () => {
		const [buyer, other] = [await newBuyer(api), await newBuyer(api)];
		const [mine, theirs] = [await savedCard(buyer), await savedCard(other)];
		const { id: customerId } = await create.customer(foreign.company, { userId: buyer.user.id });
		const elsewhere = await savedCard(buyer, { customerId });
		const query = { slug: api.company.slug };
		const drop = (caller: Pick<Caller, "call">, { id }: { id: string }) =>
			caller.call(remove, { params: { cardId: id }, query });
		for (const card of [theirs, elsewhere])
			expect(await drop(buyer, card)).toMatchObject(refusal("SAVED_CARD_NOT_FOUND", 404));
		expect((await drop(api.visitor, mine)).status).toBe(401);
		expect(await drop(buyer, mine)).toMatchObject({ body: { id: mine.id }, status: 200 });
		const left = await prisma.savedCard.findMany({
			where: { id: { in: [mine.id, theirs.id, elsewhere.id] } },
		});
		expect(left.map(({ id }) => id).sort()).toEqual([theirs.id, elsewhere.id].sort());
	});

	test("the store has to be named, by someone signed in", async () => {
		const buyer = await newBuyer(api);
		const { id: cardId } = await savedCard(buyer);
		expect((await buyer.call(list)).status).toBe(422);
		expect((await buyer.call(remove, { params: { cardId } })).status).toBe(422);
		expect((await api.visitor.call(list, { query: { slug: api.company.slug } })).status).toBe(401);
		expect(await prisma.savedCard.count({ where: { id: cardId } })).toBe(1);
	});
});

describe("status of a payment", () => {
	const get = "GET /payments/status/{token}";
	const events = "GET /payments/status/{token}/events";

	test("asking settles what SimIntPay already approved, even if its notice never came", async () => {
		const { buyer, order } = await unpaid();
		const params = { token: (await askPix(buyer, shop, order)).token };
		expect(await buyer.call(get, { params })).toMatchObject({ body: { status: "pending" }, status: 200 });
		(await simintpay.chargeOf(order)).status = "COMPLETED";
		expect((await buyer.call(get, { params })).body).toEqual({ status: "confirmed" });
		expect((await stored(order.id)).status).toBe("recebido");
	});

	test("the open screen is told of the confirmation of its own payment only", async () => {
		const [mine, theirs] = [await unpaid(), await unpaid(foreign)];
		const token = (await askPix(mine.buyer, shop, mine.order)).token;
		await askPix(theirs.buyer, foreign, theirs.order);
		const { response, status } = await mine.buyer.call(events, { params: { token } });
		expect(status).toBe(200);
		expect(response.headers.get("content-type")).toContain("text/event-stream");
		const screen = listen(response);
		const statuses = () => screen.received.map(({ data }) => data.status);
		await screen.waitFor("the current status", ({ data }) => data.status === "pending");

		// The payment of the other store, confirmed by this same server, says nothing here.
		await simintpay.settle(await simintpay.chargeOf(theirs.order));
		expect((await stored(theirs.order.id)).payment!.status).toBe("confirmed");
		expect(statuses()).not.toContain("confirmed");

		await simintpay.settle(await simintpay.chargeOf(mine.order));
		expect(await screen.waitFor("the confirmation", ({ data }) => data.status === "confirmed")).toEqual({
			data: { status: "confirmed" },
			event: "payment-status",
		});
		await screen.close();
	});

	test("the payment of someone else does not exist, neither to ask nor to listen", async () => {
		const { buyer, order } = await unpaid();
		const elsewhere = await unpaid(foreign);
		const { token } = await askPix(buyer, shop, order);
		const { token: foreignToken } = await askPix(elsewhere.buyer, foreign, elsewhere.order);
		for (const route of [get, events]) {
			for (const caller of [await newBuyer(api), await api.as("owner")])
				for (const each of [token, foreignToken, "nenhum"])
					expect(await caller.call(route, { params: { token: each } })).toMatchObject(
						refusal("PAYMENT_NOT_FOUND", 404),
					);
			expect((await api.visitor.call(route, { params: { token } })).status).toBe(401);
		}
	});
});

describe("POST /payments/{orderId}/refund", () => {
	const post = "POST /payments/{orderId}/refund";
	const refund = (caller: Pick<Caller, "call">, orderId: string, body: object) =>
		caller.call(post, { body, params: { orderId } });

	test("part of the money goes back through SimIntPay, with who returned it", async () => {
		const { charge, order } = await paid();
		const manager = await api.as("manager", { units: [shop.unit] });
		const { body, status } = await refund(manager, order.id, {
			amount: 300,
			method: "gateway",
			reason: "Faltou um item",
		});
		expect(status).toBe(200);
		expect(body).toMatchObject({ amount: 300, method: "gateway", status: "completed" });
		expect(charge.refundedCents).toBe(300);
		expect(await stored(order.id)).toMatchObject({
			payment: {
				refundedAmount: 300,
				refunds: [{ amount: 300, reason: "Faltou um item", userId: manager.user.id }],
				status: "partially_refunded",
			},
			refundedCents: 300,
		});
	});

	test("a manual one is only recorded, up to what is left", async () => {
		const { charge, order } = await paid();
		const owner = await api.as("owner");
		await refund(owner, order.id, { amount: 1000, method: "manual" });
		expect(await refund(owner, order.id, { amount: FEE + 1, method: "manual" })).toMatchObject(
			refusal("REFUND_EXCEEDS_PAYMENT", 400),
		);
		// Without an amount, the rest.
		expect((await refund(owner, order.id, { method: "manual" })).body.amount).toBe(FEE);
		expect(charge.refundedCents).toBe(0);
		expect((await stored(order.id)).payment).toMatchObject({ refundedAmount: TOTAL, status: "refunded" });
	});

	test("asked several times at once, the money goes back once", async () => {
		const { charge, order } = await paid();
		const owner = await api.as("owner");
		const answers = await Promise.all(
			Array.from({ length: 4 }, () => refund(owner, order.id, { method: "gateway" })),
		);
		expect(answers.filter(({ status }) => status === 200)).toHaveLength(1);
		expect(charge.refundedCents).toBe(TOTAL);
		expect((await stored(order.id)).refundedCents).toBe(TOTAL);
	});

	test("an unpaid order, an invalid request or another company changes nothing", async () => {
		const owner = await api.as("owner");
		const { order: waiting } = await unpaid();
		const { charge, order } = await paid();
		const elsewhere = await paid(foreign);
		expect(await refund(owner, waiting.id, { method: "manual" })).toMatchObject(
			refusal("PAYMENT_NOT_REFUNDABLE", 409),
		);
		expect((await refund(owner, order.id, { amount: 0, method: "gateway" })).status).toBe(422);
		expect((await refund(owner, order.id, { method: "pombo" })).status).toBe(422);
		for (const role of ["owner", "superAdmin"] as const)
			expect(await refund(await api.as(role), elsewhere.order.id, { method: "gateway" })).toMatchObject(
				refusal("ORDER_NOT_FOUND", 404),
			);
		for (const each of [charge, elsewhere.charge]) expect(each.refundedCents).toBe(0);
		for (const { id } of [order, elsewhere.order])
			expect((await stored(id)).payment).toMatchObject({ refunds: [], status: "confirmed" });
	});

	test("nobody returns the money of an order of a unit not assigned", async () => {
		const { charge, order } = await paid();
		const units = [await create.unit(api.company)];
		for (const role of ["unitOwner", "manager"] as const)
			for (const method of ["gateway", "manual", "cashback"])
				expect(await refund(await api.as(role, { units }), order.id, { method })).toMatchObject(
					refusal("ORDER_NOT_FOUND", 404),
				);
		// Whether these may refund at all is still open in plan 0022: here, only that this order is out of reach.
		for (const role of ["attendant", "kitchen", "courier"] as const) {
			const { status } = await refund(await api.as(role, { units }), order.id, { method: "gateway" });
			expect([403, 404]).toContain(status);
		}
		expect(charge.refundedCents).toBe(0);
		expect((await stored(order.id)).payment).toMatchObject({ refunds: [], status: "confirmed" });
	});

	test("the customer cannot return the own money, nor can nobody signed in", async () => {
		const { buyer, charge, order } = await paid();
		expect((await refund(buyer, order.id, { method: "gateway" })).status).toBe(403);
		expect((await refund(api.visitor, order.id, { method: "gateway" })).status).toBe(401);
		expect(charge.refundedCents).toBe(0);
	});
});

describe("POST /payments/webhooks/simintpay", () => {
	const post = "POST /payments/webhooks/simintpay";
	const notify = (body: object, secret: string | null = LEGACY_SECRET) =>
		api.visitor.call(post, { body, headers: secret === null ? {} : { "x-simpay-webhook-secret": secret } });

	test("an approval confirms the order, however many times it comes at once", async () => {
		const { buyer, order } = await unpaid();
		await askPix(buyer, shop, order);
		const charge = await simintpay.chargeOf(order);
		charge.status = "COMPLETED";
		const body = { paymentId: charge.paymentId, status: "COMPLETED" };
		const answers = await Promise.all(Array.from({ length: 4 }, () => notify(body)));
		answers.push(await notify(body));
		for (const answer of answers)
			expect(answer).toMatchObject({ body: { processed: true, status: "confirmed" }, status: 200 });
		const { payment, status, statusEvents } = await stored(order.id);
		expect({ payment: payment!.status, status }).toEqual({ payment: "confirmed", status: "recebido" });
		expect(statusEvents.filter(event => event.status === "recebido")).toHaveLength(1);
	});

	test("a refusal frees the order for another payment, and an unknown charge is ignored", async () => {
		const { buyer, order } = await unpaid();
		await askPix(buyer, shop, order);
		const charge = await simintpay.chargeOf(order);
		charge.status = "FAILED";
		expect((await notify({ paymentId: charge.paymentId, status: "FAILED" })).body.status).toBe("failed");
		expect(await stored(order.id)).toMatchObject({
			payment: { status: "failed" },
			status: "awaiting_payment",
		});
		expect(await notify({ paymentId: "nenhum", status: "COMPLETED" })).toMatchObject({
			body: { processed: false, status: "not_found" },
			status: 200,
		});
	});

	test("without the secret, or with an incomplete notice, nothing changes", async () => {
		const { buyer, order } = await unpaid();
		await askPix(buyer, shop, order);
		const { paymentId } = await simintpay.chargeOf(order);
		const approval = { paymentId, status: "COMPLETED" };
		for (const secret of [null, "", "x".repeat(LEGACY_SECRET.length)])
			expect(await notify(approval, secret)).toMatchObject(refusal("UNAUTHORIZED", 401));
		expect((await notify({ paymentId })).status).toBe(422);
		expect(await stored(order.id)).toMatchObject({
			payment: { status: "pending" },
			status: "awaiting_payment",
		});
	});
});
