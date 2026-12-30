import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Api, type Caller, type CallOptions, startApi } from "../support/api";
import * as create from "../support/factories";
import { prisma } from "../support/factories";
import { until } from "../support/server";
import { askPix, newBuyer, openShop, placeOrder, type Shop } from "../support/shop";
import { type SimIntPay, useSimIntPay } from "../support/simintpay";

type Customer = Awaited<ReturnType<typeof create.customer>>;

const FEE = 99;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const ago = (ms: number) => new Date(Date.now() - ms);

let api: Api;
let other: Awaited<ReturnType<typeof create.company>>;
let simintpay: SimIntPay;
beforeAll(async () => {
	api = await startApi();
	simintpay = useSimIntPay(api, { buyerFeeCents: FEE });
	other = await create.company();
}, 90_000);
afterAll(() => api?.stop());

const orderRow = (id: string) => prisma.order.findUniqueOrThrow({ where: { id } });
const ordersOf = ({ unit }: Shop) => prisma.order.count({ where: { unitId: unit.id } });
const ids = (rows: { id: string }[]) => rows.map(({ id }) => id);

describe("POST /orders", () => {
	const post = "POST /orders";

	test("records the order with its items, address and the price SimIntPay gave", async () => {
		const shop = await openShop(api.company, { deliveryFee: 500 }, { stock: 5 });
		const { address, call, customer } = await newBuyer(api);
		const items = [{ note: "Sem gelo", quantity: 2, unitProductId: shop.unitProductId }];
		const { body, status } = await call(post, {
			body: shop.body({ addressId: address.id, deliveryMethod: "delivery", items }),
		});
		expect(status).toBe(200);
		expect(body).toMatchObject({ buyerFeeTotalCents: FEE, status: "awaiting_payment", total: 2500 + FEE });
		const stored = await prisma.order.findUniqueOrThrow({
			include: { items: true, statusEvents: true },
			where: { id: body.id },
		});
		expect(stored).toMatchObject({
			addressId: address.id,
			cnpj: shop.unit.cnpj,
			companyId: api.company.id,
			customerId: customer.id,
			deliveryFee: 500,
			items: [{ note: "Sem gelo", productName: shop.product.title, quantity: 2, unitPrice: 1000 }],
			statusEvents: [{ status: "awaiting_payment" }],
			subtotal: 2000,
			total: 2500 + FEE,
			unitId: shop.unit.id,
		});
		expect(await shop.stock()).toBe(3);
	});

	test("the first order creates the record of the account in the store", async () => {
		const shop = await openShop(api.company);
		const elsewhere = await create.customer(other);
		const { call } = await api.signIn(elsewhere.user.email);
		const { body } = await call(post, { body: shop.body() });
		const { customerId } = await orderRow(body.id);
		expect(customerId).not.toBe(elsewhere.id);
		expect(await prisma.customer.findUniqueOrThrow({ where: { id: customerId } })).toMatchObject({
			companyId: api.company.id,
			userId: elsewhere.userId,
		});
	});

	test("two customers may use the same key, each with an order", async () => {
		const shop = await openShop(api.company);
		const body = shop.body();
		const [first, second] = [await newBuyer(api), await newBuyer(api)];
		const answers = [await first.call(post, { body }), await second.call(post, { body })];
		expect(answers.map(answer => answer.body.customerId)).toEqual([first.customer.id, second.customer.id]);
		expect(await ordersOf(shop)).toBe(2);
	});

	test("an invalid request creates nothing", async () => {
		const shop = await openShop(api.company, {}, { stock: 5 });
		const { call } = await newBuyer(api);
		const item = { quantity: 1, unitProductId: shop.unitProductId };
		const invalid: object[] = [
			{ items: [] },
			{ items: [{ ...item, quantity: 0 }] },
			{ items: [{ ...item, quantity: 1.5 }] },
			{ idempotencyKey: "repetida" },
			{ deliveryMethod: "drone" },
			{ redeemCashbackCents: -1 },
		];
		for (const data of invalid) expect((await call(post, { body: shop.body(data) })).status).toBe(422);
		expect((await api.visitor.call(post, { body: shop.body() })).status).toBe(401);
		expect(await ordersOf(shop)).toBe(0);
		expect(await shop.stock()).toBe(5);
	});

	test("what cannot be sold or paid is refused, and nothing is reserved", async () => {
		const shop = await openShop(api.company, {}, { stock: 5 });
		const foreign = await openShop(other);
		const { call } = await newBuyer(api);
		const refusals: [string, number, object][] = [
			["UNIT_NOT_FOUND", 404, { unitSlug: foreign.unit.slug }],
			["COMPANY_NOT_FOUND", 404, { slug: "nenhuma" }],
			["INVALID_ITEM", 400, { items: [{ quantity: 1, unitProductId: foreign.unitProductId }] }],
			["INSUFFICIENT_STOCK", 409, { items: [{ quantity: 6, unitProductId: shop.unitProductId }] }],
			["COUPON_NOT_FOUND", 404, { couponCode: (await create.coupon(other)).code }],
		];
		for (const [error, status, data] of refusals)
			expect(await call(post, { body: shop.body(data) })).toMatchObject({ body: { error }, status });
		expect(await ordersOf(shop)).toBe(0);
		expect(await ordersOf(foreign)).toBe(0);
		expect(await shop.stock()).toBe(5);
	});

	test("a closed unit takes no orders", async () => {
		const shop = await openShop(api.company, { isOpenManual: false });
		const { call } = await newBuyer(api);
		expect(await call(post, { body: shop.body() })).toMatchObject({
			body: { error: "UNIT_CLOSED" },
			status: 422,
		});
		expect(await ordersOf(shop)).toBe(0);
	});

	test("the unit's minimum order and delivery methods are enforced", async () => {
		const minimum = await openShop(api.company, { minOrderCents: 1500 });
		const onlyPickup = await openShop(api.company, { deliveryMethods: ["pickup"] });
		const { address, call } = await newBuyer(api);
		for (const [shop, data, error] of [
			[minimum, { addressId: address.id, deliveryMethod: "delivery" }, "BELOW_MIN_ORDER"],
			[onlyPickup, { addressId: address.id, deliveryMethod: "delivery" }, "DELIVERY_METHOD_UNAVAILABLE"],
		] as const)
			expect(await call(post, { body: shop.body(data) })).toMatchObject({ body: { error }, status: 422 });
		expect(await ordersOf(minimum)).toBe(0);
		expect(await ordersOf(onlyPickup)).toBe(0);
		expect((await call(post, { body: minimum.body({ deliveryMethod: "pickup" }) })).status).toBe(200);
		expect((await call(post, { body: onlyPickup.body() })).status).toBe(200);
	});

	test("without a price from SimIntPay there is no order", async () => {
		const shop = await openShop(api.company, {}, { stock: 5 });
		const { call } = await newBuyer(api);
		simintpay.offline = true;
		const { body, status } = await call(post, { body: shop.body() });
		simintpay.offline = false;
		expect({ error: body.error, status }).toEqual({ error: "PRICING_UNAVAILABLE", status: 503 });
		expect(await ordersOf(shop)).toBe(0);
		expect(await shop.stock()).toBe(5);
	});

	test("credits above the balance are refused, even when another customer has them", async () => {
		await prisma.company.update({ data: { loyaltyEnabled: true }, where: { id: api.company.id } });
		const shop = await openShop(api.company, { loyaltyEnabled: true });
		const rich = await newBuyer(api);
		const { id: orderId } = await create.order({ customer: rich.customer, unit: shop.unit });
		await prisma.cashbackLedger.create({
			data: { amount: 500, customerId: rich.customer.id, orderId, type: "accrual" },
		});
		const body = shop.body({ redeemCashbackCents: 500 });
		const { call } = await newBuyer(api);
		expect((await call(post, { body })).body).toEqual({ error: "INSUFFICIENT_BALANCE" });
		expect((await rich.call(post, { body })).body).toMatchObject({ cashbackCentsRedeemed: 500 });
	});

	test("a delivery goes to an address of the customer, which has to be named", async () => {
		const shop = await openShop(api.company);
		const { address, call } = await newBuyer(api);
		const { address: foreign } = await newBuyer(api);
		for (const addressId of [undefined, null, foreign.id])
			expect(await call(post, { body: shop.body({ addressId, deliveryMethod: "delivery" }) })).toMatchObject({
				body: { error: "DELIVERY_ADDRESS_REQUIRED" },
				status: 400,
			});
		expect(await ordersOf(shop)).toBe(0);
		const accepted = await call(post, {
			body: shop.body({ addressId: address.id, deliveryMethod: "delivery" }),
		});
		expect(accepted.status).toBe(200);
	});

	test("the delivery costs what the saved address costs, whatever the client says", async () => {
		const shop = await openShop(api.company, {
			deliveryFee: 500,
			deliveryFeeFallbackEnabled: false,
			deliveryZones: { create: [{ fee: 300, radiusKm: 3 }] },
			latitude: -8.05,
			longitude: -34.9,
		});
		const { call, customer } = await newBuyer(api);
		const near = { latitude: -8.051, longitude: -34.901 };
		const { id: nearId } = await create.address(customer, near);
		const { id: farId } = await create.address(customer, { latitude: -9, longitude: -36 });
		const freight = await api.visitor.call("POST /public/freight/simulate", {
			body: { ...near, slug: api.company.slug, unitId: shop.unit.id },
		});
		expect(freight.body.deliveryFee).toBe(300);
		const deliver = (addressId: string) =>
			call(post, { body: shop.body({ ...near, addressId, deliveryFee: 1, deliveryMethod: "delivery" }) });
		expect((await deliver(nearId)).body).toMatchObject({ deliveryFee: 300, total: 1300 + FEE });
		expect(await deliver(farId)).toMatchObject({ body: { error: "OUT_OF_DELIVERY_RANGE" }, status: 422 });
		expect(await ordersOf(shop)).toBe(1);
	});

	test("a pickup has no address, whatever is sent", async () => {
		const shop = await openShop(api.company);
		const { address: foreign } = await newBuyer(api);
		for (const addressId of [foreign.id, "nenhum"]) {
			const { call } = await newBuyer(api);
			const { body, status } = await call(post, { body: shop.body({ addressId }) });
			expect(status).toBe(200);
			expect((await orderRow(body.id)).addressId).toBeNull();
		}
	});
});

describe("POST /orders/fees/quote", () => {
	const quote = "POST /orders/fees/quote";
	const ask = (shop: Shop, data: object = {}) =>
		api.visitor.call(quote, {
			body: {
				items: [{ quantity: 2, unitProductId: shop.unitProductId }],
				slug: shop.company.slug,
				unitSlug: shop.unit.slug,
				...data,
			},
		});

	test("anyone sees the total before buying, with discounts and delivery", async () => {
		const shop = await openShop(api.company);
		const { body, status } = await ask(shop, { deliveryFeeCents: 500, discountCents: 300 });
		expect(status).toBe(200);
		expect(body).toMatchObject({
			baseAmountCents: 2200,
			buyerFeeTotalCents: FEE,
			fees: [{ amountCents: FEE, applicationScope: "order" }],
			totalAmountCents: 2200 + FEE,
			visibleFeeTotalCents: FEE,
		});
		expect(await ordersOf(shop)).toBe(0);
	});

	test("the product of another store is refused; an unknown store has no price", async () => {
		const [shop, foreign] = [await openShop(api.company), await openShop(other)];
		const items = [{ quantity: 1, unitProductId: foreign.unitProductId }];
		expect(await ask(shop, { items })).toMatchObject({ body: { error: "INVALID_ITEM" }, status: 400 });
		expect((await ask(shop, { unitSlug: foreign.unit.slug })).body).toMatchObject({ totalAmountCents: 0 });
		expect((await ask(shop, { slug: "nenhuma" })).body).toMatchObject({ totalAmountCents: 0 });
	});

	test("an invalid cart is refused, and so is a price SimIntPay did not give", async () => {
		const shop = await openShop(api.company);
		expect((await ask(shop, { items: [] })).status).toBe(422);
		expect((await ask(shop, { discountCents: -1 })).status).toBe(422);
		simintpay.offline = true;
		const { body, status } = await ask(shop);
		simintpay.offline = false;
		expect({ error: body.error, status }).toEqual({ error: "PRICING_UNAVAILABLE", status: 503 });
	});
});

describe("carts of buyers without an account", () => {
	const save = "POST /orders/drafts";
	const claim = "POST /orders/drafts/{draftId}/claim";
	const cart = (shop: Shop, data: object = {}) => ({
		deliveryMethod: "pickup",
		items: [
			{
				id: shop.unitProductId,
				lineKey: "1",
				note: "",
				options: [],
				priceCents: 1000,
				productId: shop.product.id,
				quantity: 2,
				title: shop.product.title,
			},
		],
		slug: shop.company.slug,
		unitSlug: shop.unit.slug,
		...data,
	});

	test("a visitor saves the cart, and only the first account to claim it gets it back", async () => {
		const shop = await openShop(api.company);
		const saved = await api.visitor.call(save, { body: cart(shop) });
		expect(saved.status).toBe(200);
		const params = { draftId: saved.body.id };
		expect((await api.visitor.call(claim, { params })).status).toBe(401);
		const { call, user } = await api.asCustomer();
		// The link may be opened twice.
		for (let time = 0; time < 2; time++)
			expect(await call(claim, { params })).toMatchObject({ body: cart(shop), status: 200 });
		const stranger = await api.asCustomer();
		expect(await stranger.call(claim, { params })).toMatchObject({
			body: { error: "DRAFT_NOT_FOUND" },
			status: 404,
		});
		expect(await prisma.orderDraft.findUniqueOrThrow({ where: { id: saved.body.id } })).toMatchObject({
			companyId: api.company.id,
			userId: user.id,
		});
	});

	test("an expired cart is gone", async () => {
		const { body } = await api.visitor.call(save, { body: cart(await openShop(api.company)) });
		await prisma.orderDraft.update({ data: { expiresAt: ago(1_000) }, where: { id: body.id } });
		const { call } = await api.asCustomer();
		expect((await call(claim, { params: { draftId: body.id } })).status).toBe(404);
	});

	test("an invalid cart, or of a unit that is not of the store, is not saved", async () => {
		const [shop, foreign] = [await openShop(api.company), await openShop(other)];
		const before = await prisma.orderDraft.count();
		const statusOf = async (data: object) =>
			(await api.visitor.call(save, { body: cart(shop, data) })).status;
		expect(await statusOf({ items: [] })).toBe(422);
		expect(await statusOf({ unitSlug: foreign.unit.slug })).toBe(404);
		expect(await statusOf({ slug: "nenhuma" })).toBe(404);
		expect(await prisma.orderDraft.count()).toBe(before);
	});

	test("the same address saves at most 20 carts in ten minutes", async () => {
		const body = cart(await openShop(api.company));
		const headers = { "x-forwarded-for": "192.0.2.30" };
		// Saving a cart also clears the expired ones.
		const saved = () => prisma.orderDraft.count({ where: { expiresAt: { gt: new Date() } } });
		const before = await saved();
		for (let time = 0; time < 20; time++)
			expect((await api.visitor.call(save, { body, headers })).status).toBe(200);
		const refused = await api.visitor.call(save, { body, headers });
		expect(refused).toMatchObject({ body: { error: "RATE_LIMITED" }, status: 429 });
		expect(Number(refused.response.headers.get("retry-after"))).toBeGreaterThan(0);
		expect(await saved()).toBe(before + 20);
	});
});

describe("orders of the customer", () => {
	const mine = "GET /orders/mine";
	const track = "GET /orders/{orderId}/track";

	test("the history has only the customer's own orders in this store, the newest first", async () => {
		const { unit } = await openShop(api.company);
		const { call, customer, user } = await newBuyer(api);
		const old = await create.order({ customer, unit }, { createdAt: ago(DAY), status: "entregue" });
		const recent = await create.order({ customer, unit }, { status: "recebido" });
		const refunded = await create.order({ customer, unit }, { status: "cancelado" });
		await create.payment(refunded, { status: "refunded" });
		const cancelled = await create.order({ customer, unit }, { status: "cancelado" });
		await create.payment(cancelled, { status: "pending" });
		await create.order({ customer, unit }, { status: "falta_de_pagamento" });
		await create.order({ customer: (await newBuyer(api)).customer, unit }, { status: "recebido" });
		const elsewhere = await create.order(
			{ customer: await create.customer(other, { userId: user.id }), unit: await create.unit(other) },
			{ status: "recebido" },
		);
		const list = async (slug: string) => (await call(mine, { query: { slug } })).body;
		expect(ids(await list(api.company.slug))).toEqual([refunded.id, recent.id, old.id]);
		expect(ids(await list(other.slug))).toEqual([elsewhere.id]);
	});

	test("the store has to be named and exist, by someone signed in", async () => {
		const { call } = await newBuyer(api);
		expect((await call(mine)).status).toBe(422);
		expect((await call(mine, { query: { slug: "nenhuma" } })).status).toBe(404);
		const query = { slug: api.company.slug };
		expect((await api.visitor.call(mine, { query })).status).toBe(401);
	});

	test("the customer follows the own order, with the code to receive it", async () => {
		const shop = await openShop(api.company);
		const { call, customer } = await newBuyer(api);
		const order = await create.order(
			{ customer, unit: shop.unit },
			{ deliveryCode: "0042", items: [{ product: shop.product, quantity: 2 }], status: "em_preparo" },
		);
		const query = { slug: api.company.slug };
		const { body, status } = await call(track, { params: { orderId: order.id }, query });
		expect(status).toBe(200);
		expect(body).toMatchObject({
			deliveryCode: "0042",
			id: order.id,
			items: [{ productName: shop.product.title, quantity: 2 }],
			status: "em_preparo",
			unitSlug: shop.unit.slug,
		});
	});

	test("the order of someone else, or of another store, does not exist", async () => {
		const { unit } = await openShop(api.company);
		const { customer } = await newBuyer(api);
		const order = await create.order({ customer, unit }, { status: "recebido" });
		const foreign = await create.order(
			{ customer: await create.customer(other, { userId: customer.userId }), unit: await create.unit(other) },
			{ status: "recebido" },
		);
		const query = { slug: api.company.slug };
		const follow = async (caller: Pick<Caller, "call">, orderId: string) =>
			(await caller.call(track, { params: { orderId }, query })).status;
		expect(await follow(await newBuyer(api), order.id)).toBe(404);
		expect(await follow(await api.as("owner"), order.id)).toBe(404);
		expect(await follow(await api.signIn(customer.user.email), foreign.id)).toBe(404);
		expect(await follow(api.visitor, order.id)).toBe(401);
		const { call } = await api.signIn(customer.user.email);
		expect((await call(track, { params: { orderId: order.id } })).status).toBe(422);
	});
});

/** One order of a customer of this company in the unit, received and paid outside SimIntPay. */
async function received(shop: Shop, data: Parameters<typeof create.order>[1] = {}, buyer?: Customer) {
	const customer = buyer ?? (await create.customer(shop.company));
	return create.order(
		{ customer, unit: shop.unit },
		{ items: [{ product: shop.product }], status: "recebido", ...data },
	);
}

describe("GET /orders", () => {
	const list = "GET /orders";

	test("the owner sees the whole store, the newest first; other companies stay out", async () => {
		const [first, second, foreign] = [
			await openShop(api.company),
			await openShop(api.company),
			await openShop(other),
		];
		const old = await received(first, { createdAt: ago(1_000) });
		const recent = await received(second);
		const theirs = await received(foreign);
		for (const role of ["owner", "superAdmin"] as const) {
			const { call } = await api.as(role);
			const seen = ids((await call(list)).body);
			expect(seen.filter(id => id === old.id || id === recent.id)).toEqual([recent.id, old.id]);
			expect(seen).not.toContain(theirs.id);
			expect((await call(list, { query: { unitId: foreign.unit.id } })).body).toEqual([]);
			expect((await call(list, { query: { customerId: theirs.customerId } })).body).toEqual([]);
		}
	});

	test("staff see the assigned units, and the courier only the own deliveries", async () => {
		const [shop, neighbor] = [await openShop(api.company), await openShop(api.company)];
		const pickup = await received(shop);
		const delivery = await received(shop, { deliveryMethod: "delivery" });
		const away = await received(neighbor, { deliveryMethod: "delivery" });
		for (const role of ["manager", "kitchen"] as const) {
			const { call } = await api.as(role, { units: [shop.unit] });
			expect(ids((await call(list)).body).sort()).toEqual([pickup.id, delivery.id].sort());
			expect((await call(list, { query: { unitId: neighbor.unit.id } })).status).toBe(403);
			expect((await call(list, { query: { customerId: away.customerId } })).body).toEqual([]);
		}
		const courier = await api.as("courier", { units: [shop.unit] });
		expect((await courier.call(list)).body).toEqual([]);
		await prisma.delivery.create({
			data: {
				companyId: api.company.id,
				courierId: courier.user.id,
				orderId: delivery.id,
				unitId: shop.unit.id,
			},
		});
		expect((await courier.call(list)).body).toMatchObject([
			{ delivery: { courierId: courier.user.id }, id: delivery.id },
		]);
	});

	test("each filter of the screen keeps only the matching orders", async () => {
		const shop = await openShop(api.company);
		const { id: couponId } = await create.coupon(api.company);
		const target = await create.customer(api.company, {
			phone: "5581977776666",
			user: { name: "Zuleica Prado" },
		});
		const wanted = await received(
			shop,
			{
				couponId,
				deliveryMethod: "delivery",
				firstUtmCampaign: "natal",
				firstUtmSource: "ig",
				status: "pronto",
			},
			target,
		);
		const rest = await received(shop);
		const { call } = await api.as("owner");
		const filter = async (query: CallOptions["query"]) =>
			ids((await call(list, { query: { unitId: shop.unit.id, ...query } })).body);
		expect(await filter({})).toHaveLength(2);
		for (const query of [
			{ customerId: target.id },
			{ deliveryMethod: "delivery" },
			{ hasCoupon: true },
			{ search: "zuleica" },
			{ search: "97777" },
			{ search: wanted.id },
			{ status: "pronto" },
			{ utmSource: "IG" },
			{ utmCampaign: "natal", utmSource: "ig" },
		])
			expect({ found: await filter(query), query }).toEqual({ found: [wanted.id], query });
		expect(await filter({ hasCoupon: false })).toEqual([rest.id]);
		expect(await filter({ utmCampaign: "natal", utmSource: "google" })).toEqual([]);
	});

	test("the period selects by date, and what is still open is always on today's board", async () => {
		const shop = await openShop(api.company, { timeZone: "UTC" });
		const at = (day: string) => new Date(`${day}T15:00:00.000Z`);
		const open = await received(shop, { createdAt: at("2026-03-10") });
		const done = await received(shop, { createdAt: at("2026-03-11"), status: "entregue" });
		const { call } = await api.as("owner");
		const board = async (query: Record<string, string> = {}) =>
			ids((await call(list, { query: { unitId: shop.unit.id, ...query } })).body);
		expect(await board()).toEqual([open.id]);
		expect(await board({ from: "2026-03-11", to: "2026-03-11" })).toEqual([done.id]);
		expect(await board({ from: "2026-03-10", to: "2026-03-11" })).toEqual([done.id, open.id]);
		expect(await board({ from: "2026-03-10T15:00:01.000Z", to: "2026-03-12T00:00:00.000Z" })).toEqual([
			done.id,
		]);
	});

	test("an invalid filter, a customer or nobody signed in is refused", async () => {
		const { call } = await api.as("owner");
		expect((await call(list, { query: { hasCoupon: "talvez" } })).status).toBe(422);
		expect((await call(list, { query: { deliveryMethod: "drone" } })).status).toBe(422);
		expect((await (await newBuyer(api)).call(list)).status).toBe(403);
		expect((await api.visitor.call(list)).status).toBe(401);
	});
});

describe("GET /orders/{orderId}/receipt", () => {
	const receipt = "GET /orders/{orderId}/receipt";

	test("the kitchen prints an order of its unit, which stays as it was", async () => {
		const shop = await openShop(api.company);
		const customer = await create.customer(api.company, { cpf: create.cpf(), phone: "5581911112222" });
		const { id: orderId } = await received(shop, { deliveryCode: "0042" }, customer);
		const before = await orderRow(orderId);
		const { call } = await api.as("kitchen", { units: [shop.unit] });
		const { body, status } = await call(receipt, { params: { orderId } });
		expect(status).toBe(200);
		expect(body).toMatchObject({
			companyName: api.company.name,
			customer: { cpf: customer.cpf, phone: customer.phone },
			deliveryCode: "0042",
			isFirstOrder: true,
			items: [{ productName: shop.product.title, quantity: 1, total: 1000 }],
			unit: { id: shop.unit.id },
		});
		expect(await orderRow(orderId)).toEqual(before);
	});

	test("whoever is tied to units prints only the orders of those", async () => {
		const [shop, neighbor] = [await openShop(api.company), await openShop(api.company)];
		const params = { orderId: (await received(shop)).id };
		for (const role of ["unitOwner", "manager", "attendant", "kitchen"] as const) {
			const statusIn = async (...units: { id: string }[]) =>
				(await (await api.as(role, { units })).call(receipt, { params })).status;
			expect({
				both: await statusIn(neighbor.unit, shop.unit),
				elsewhere: await statusIn(neighbor.unit),
				role,
			}).toEqual({ both: 200, elsewhere: 404, role });
		}
	});

	test("another company, or the kitchen of another unit, is told it does not exist", async () => {
		const [shop, neighbor] = [await openShop(api.company), await openShop(api.company)];
		const { id } = await received(shop);
		const foreign = await received(await openShop(other));
		const kitchen = await api.as("kitchen", { units: [neighbor.unit] });
		const notFound = { body: { error: "ORDER_NOT_FOUND" }, status: 404 };
		expect(await kitchen.call(receipt, { params: { orderId: id } })).toMatchObject(notFound);
		for (const role of ["owner", "superAdmin"] as const) {
			const { call } = await api.as(role);
			expect(await call(receipt, { params: { orderId: foreign.id } })).toMatchObject(notFound);
		}
	});

	test("couriers and customers do not print it", async () => {
		const shop = await openShop(api.company);
		const buyer = await newBuyer(api);
		const { id: orderId } = await received(shop, {}, buyer.customer);
		const params = { orderId };
		const courier = await api.as("courier", { units: [shop.unit] });
		expect((await courier.call(receipt, { params })).status).toBe(403);
		expect((await buyer.call(receipt, { params })).status).toBe(403);
		expect((await api.visitor.call(receipt, { params })).status).toBe(401);
	});
});

describe("PATCH /orders/{orderId}/status", () => {
	const patch = "PATCH /orders/{orderId}/status";
	const move = async (caller: Pick<Caller, "call">, orderId: string, body: object) => {
		const answer = await caller.call(patch, { body, params: { orderId } });
		return { body: answer.body, status: answer.status };
	};

	test("the kitchen starts the preparation, and the customer is told by email", async () => {
		const shop = await openShop(api.company);
		const order = await received(shop);
		const kitchen = await api.as("kitchen", { units: [shop.unit] });
		const { body, status } = await move(kitchen, order.id, {
			estimatedMinutes: 15,
			preparedById: kitchen.user.id,
			status: "em_preparo",
		});
		expect(status).toBe(200);
		expect(body).toMatchObject({ id: order.id, status: "em_preparo" });
		const stored = await prisma.order.findUniqueOrThrow({
			include: { customer: { include: { user: true } }, statusEvents: true },
			where: { id: order.id },
		});
		expect(stored).toMatchObject({
			preparedById: kitchen.user.id,
			status: "em_preparo",
			statusEvents: [{ status: "em_preparo" }],
		});
		const minutes = (stored.estimatedStatusCompletionAt!.getTime() - Date.now()) / MINUTE;
		expect(Math.round(minutes)).toBe(15);
		const { email } = stored.customer.user;
		await until("the email", () => api.backend.mail.mails.find(({ to }) => to === email));
	});

	test("cancelling before the preparation returns the stock, once", async () => {
		const shop = await openShop(api.company, {}, { stock: 4 });
		const { id } = await received(shop, { items: [{ product: shop.product, quantity: 2 }] });
		const owner = await api.as("owner");
		for (let time = 0; time < 2; time++)
			expect((await move(owner, id, { cancelReason: "Sem gás", status: "cancelado" })).status).toBe(200);
		expect(await orderRow(id)).toMatchObject({ cancelReason: "Sem gás", status: "cancelado" });
		expect(await shop.stock()).toBe(6);
	});

	test("an impossible or invalid change is refused, and the order stays", async () => {
		const shop = await openShop(api.company);
		const { id } = await received(shop);
		const owner = await api.as("owner");
		const invalid: object[] = [
			{ status: "perdido" },
			{ status: "awaiting_payment" },
			{ estimatedMinutes: 0, status: "em_preparo" },
			// Without saying which problem.
			{ status: "problema" },
			// It is a pickup.
			{ status: "saiu_para_entrega" },
		];
		for (const body of invalid) expect((await move(owner, id, body)).status).toBe(422);
		expect((await orderRow(id)).status).toBe("recebido");
		expect((await move(owner, id, { problemReason: "Faltou suco", status: "problema" })).status).toBe(200);
		expect(await orderRow(id)).toMatchObject({ problemReason: "Faltou suco", status: "problema" });
	});

	test("only a cook of the company takes the order", async () => {
		const shop = await openShop(api.company);
		const { id } = await received(shop);
		const owner = await api.as("owner");
		const strangers = [owner.user, await create.staff(other, "kitchen")];
		for (const { id: preparedById } of strangers)
			expect((await move(owner, id, { preparedById, status: "em_preparo" })).status).toBe(403);
		expect(await orderRow(id)).toMatchObject({ preparedById: null, status: "recebido" });
	});

	test("an order cancelled and refunded in full is not reopened", async () => {
		const shop = await openShop(api.company);
		const order = await received(shop, { status: "cancelado" });
		await create.payment(order, { refundedAmount: order.total, status: "refunded" });
		expect(await move(await api.as("owner"), order.id, { status: "em_preparo" })).toEqual({
			body: { error: "ORDER_REFUNDED" },
			status: 409,
		});
		expect((await orderRow(order.id)).status).toBe("cancelado");
	});

	test("staff do not reach the order of a unit not assigned, and its money stays", async () => {
		const [shop, neighbor] = [await openShop(api.company), await openShop(api.company)];
		const buyer = await newBuyer(api);
		const order = await placeOrder(buyer, shop, { addressId: buyer.address.id, deliveryMethod: "delivery" });
		await askPix(buyer, shop, order);
		const charge = await simintpay.chargeOf(order);
		await simintpay.settle(charge);
		for (const role of ["unitOwner", "manager", "attendant", "kitchen", "courier"] as const) {
			const caller = await api.as(role, { units: [neighbor.unit] });
			for (const status of ["em_preparo", "cancelado"])
				expect({ role, ...(await move(caller, order.id, { status })) }).toEqual({
					body: { error: "ORDER_NOT_FOUND" },
					role,
					status: 404,
				});
		}
		expect(await orderRow(order.id)).toMatchObject({ refundedCents: 0, status: "recebido" });
		expect(charge.refundedCents).toBe(0);
		const manager = await api.as("manager", { units: [neighbor.unit, shop.unit] });
		expect((await move(manager, order.id, { status: "cancelado" })).status).toBe(200);
		expect(charge.refundedCents).toBe(order.total);
	});

	test("a courier moves the orders of the own deliveries, to any stage, and no other", async () => {
		const shop = await openShop(api.company);
		const [courier, colleague] = [
			await api.as("courier", { units: [shop.unit] }),
			await api.as("courier", { units: [shop.unit] }),
		];
		const { id } = await received(shop, { deliveryMethod: "delivery", status: "pronto" });
		const notFound = { body: { error: "ORDER_NOT_FOUND" }, status: 404 };
		expect(await move(courier, id, { status: "saiu_para_entrega" })).toEqual(notFound);
		await prisma.delivery.create({
			data: {
				companyId: api.company.id,
				courierId: courier.user.id,
				orderId: id,
				unitId: shop.unit.id,
			},
		});
		expect(await move(colleague, id, { status: "saiu_para_entrega" })).toEqual(notFound);
		expect((await orderRow(id)).status).toBe("pronto");
		for (const status of ["saiu_para_entrega", "entregue", "em_preparo"]) {
			expect((await move(courier, id, { status })).status).toBe(200);
			expect((await orderRow(id)).status).toBe(status);
		}
	});

	test("the order of another company does not exist, and customers change none", async () => {
		const foreign = await received(await openShop(other));
		const body = { status: "em_preparo" };
		for (const role of ["owner", "superAdmin"] as const)
			expect(await move(await api.as(role), foreign.id, body)).toEqual({
				body: { error: "ORDER_NOT_FOUND" },
				status: 404,
			});
		const buyer = await newBuyer(api);
		const { id } = await received(await openShop(api.company), {}, buyer.customer);
		expect((await move(buyer, id, body)).status).toBe(403);
		expect((await move(api.visitor, id, body)).status).toBe(401);
		for (const orderId of [foreign.id, id]) expect((await orderRow(orderId)).status).toBe("recebido");
	});
});

describe("GET /orders/origin-metrics", () => {
	const metrics = "GET /orders/origin-metrics";
	const sold = async (shop: Shop, subtotal: number, data: Parameters<typeof create.order>[1] = {}) => {
		const order = await received(shop, { items: [], subtotal, ...data });
		await create.payment(order, { netAmountCents: order.total, status: "confirmed" });
		return order;
	};

	test("the manager sees the sales of the assigned units by campaign, the best first", async () => {
		const [shop, neighbor] = [await openShop(api.company), await openShop(api.company)];
		const campaign = { firstUtmCampaign: "natal", firstUtmSource: "ig" };
		await sold(shop, 1000, campaign);
		await sold(shop, 3000, campaign);
		await sold(shop, 700);
		// Neither unpaid nor cancelled orders are sales.
		await received(shop, { ...campaign, subtotal: 5000 });
		await sold(shop, 5000, { ...campaign, status: "cancelado" });
		await sold(neighbor, 9000, campaign);
		const { call } = await api.as("manager", { units: [shop.unit] });
		const { body, status } = await call(metrics);
		expect(status).toBe(200);
		expect(body).toMatchObject({
			origins: [
				{ averageTicketCents: 2000, campaign: "natal", orders: 2, revenueCents: 4000, source: "ig" },
				{ orders: 1, revenueCents: 700, source: null },
			],
			totals: { averageTicketCents: 1567, orders: 3, revenueCents: 4700 },
		});
		expect((await call(metrics, { query: { utmSource: "ig" } })).body.totals.orders).toBe(2);
		expect((await call(metrics, { query: { to: "2020-01-01" } })).body.totals.orders).toBe(0);
		expect((await call(metrics, { query: { unitId: neighbor.unit.id } })).status).toBe(403);
	});

	test("the owner filters by unit and never sees another company", async () => {
		const [shop, foreign] = [await openShop(api.company), await openShop(other)];
		await sold(shop, 1000);
		await sold(foreign, 9000);
		const { call } = await api.as("owner");
		const totals = async (query = {}) => (await call(metrics, { query })).body.totals;
		expect(await totals({ unitId: shop.unit.id })).toMatchObject({ orders: 1, revenueCents: 1000 });
		expect(await totals({ unitId: foreign.unit.id })).toMatchObject({ orders: 0, revenueCents: 0 });
		const paid = { payment: { status: "confirmed" }, status: { not: "cancelado" } };
		const own = await prisma.order.count({ where: { ...paid, companyId: api.company.id } });
		expect((await totals()).orders).toBe(own);
	});

	test("customers and nobody signed in are refused", async () => {
		expect((await (await newBuyer(api)).call(metrics)).status).toBe(403);
		expect((await api.visitor.call(metrics)).status).toBe(401);
	});
});

describe("POST /orders/close-day", () => {
	const close = "POST /orders/close-day";
	const startedAt = async ({ id }: { id: string }) =>
		(await prisma.company.findUniqueOrThrow({ where: { id } })).orderBoardStartedAt;

	test("marks the end of the day of this company only, and cancels nothing", async () => {
		const { id } = await received(await openShop(api.company));
		const { call } = await api.as("owner");
		const { body, status } = await call(close);
		expect(status).toBe(200);
		expect((await startedAt(api.company))!.toISOString()).toBe(body.orderBoardStartedAt);
		expect(Date.now() - Date.parse(body.orderBoardStartedAt)).toBeLessThan(MINUTE);
		expect(await startedAt(other)).toBeNull();
		expect((await orderRow(id)).status).toBe("recebido");
	});

	test("customers and nobody signed in are refused", async () => {
		const before = await startedAt(api.company);
		expect((await (await newBuyer(api)).call(close)).status).toBe(403);
		expect((await api.visitor.call(close)).status).toBe(401);
		expect(await startedAt(api.company)).toEqual(before);
	});
});

describe("simultaneous orders", () => {
	const post = "POST /orders";

	test("the same request sent several times at once makes one order", async () => {
		const shop = await openShop(api.company, {}, { stock: 5 });
		const { call } = await newBuyer(api);
		const body = shop.body({ items: [{ quantity: 2, unitProductId: shop.unitProductId }] });
		const answers = await Promise.all(Array.from({ length: 6 }, () => call(post, { body })));
		expect(answers.map(({ status }) => status)).toEqual(Array(6).fill(200));
		expect(new Set(answers.map(answer => answer.body.id)).size).toBe(1);
		expect(await ordersOf(shop)).toBe(1);
		expect(await shop.stock()).toBe(3);
		// Sent again later, it is still the same one.
		expect((await call(post, { body })).body.id).toBe(answers[0]!.body.id);
	});

	test("several customers dispute the last item and one takes it", async () => {
		const shop = await openShop(api.company, {}, { stock: 1 });
		const buyers = await Promise.all(Array.from({ length: 4 }, () => newBuyer(api)));
		const answers = await Promise.all(buyers.map(({ call }) => call(post, { body: shop.body() })));
		expect(answers.map(({ status }) => status).sort()).toEqual([200, 409, 409, 409]);
		expect(answers.filter(({ body }) => body.error === "INSUFFICIENT_STOCK")).toHaveLength(3);
		expect(await ordersOf(shop)).toBe(1);
		expect(await shop.stock()).toBe(0);
	});

	test("a coupon scoped to a product only applies to an order that has it", async () => {
		const shop = await openShop(api.company);
		const other = await create.product(api.company, { units: [shop.unit] });
		const scoped = await create.coupon(api.company, { productIds: [other.id] });
		const { call } = await newBuyer(api);
		expect(await call(post, { body: shop.body({ couponCode: scoped.code }) })).toMatchObject({
			body: { error: "COUPON_OUT_OF_SCOPE" },
			status: 422,
		});
		expect(
			(
				await call(post, {
					body: shop.body({
						couponCode: scoped.code,
						items: [{ quantity: 1, unitProductId: other.unitProducts[0]!.id }],
					}),
				})
			).status,
		).toBe(200);
	});

	test("a per-customer coupon refuses the same customer's second order", async () => {
		const shop = await openShop(api.company);
		const limited = await create.coupon(api.company, { maxUsesPerCustomer: 1 });
		const buyer = await newBuyer(api);
		expect((await buyer.call(post, { body: shop.body({ couponCode: limited.code }) })).status).toBe(200);
		expect(
			await buyer.call(post, {
				body: shop.body({
					couponCode: limited.code,
					items: [{ quantity: 2, unitProductId: shop.unitProductId }],
				}),
			}),
		).toMatchObject({ body: { error: "COUPON_EXHAUSTED" }, status: 422 });
		const another = await newBuyer(api);
		expect((await another.call(post, { body: shop.body({ couponCode: limited.code }) })).status).toBe(200);
	});

	test("the last use of a coupon goes to one customer", async () => {
		const shop = await openShop(api.company);
		const { code, id } = await create.coupon(api.company, { maxUses: 1 });
		const buyers = await Promise.all(Array.from({ length: 4 }, () => newBuyer(api)));
		const answers = await Promise.all(
			buyers.map(({ call }) => call(post, { body: shop.body({ couponCode: code }) })),
		);
		expect(answers.map(({ status }) => status).sort()).toEqual([200, 422, 422, 422]);
		expect((await prisma.coupon.findUniqueOrThrow({ where: { id } })).usedCount).toBe(1);
		expect(await ordersOf(shop)).toBe(1);
	});
});
