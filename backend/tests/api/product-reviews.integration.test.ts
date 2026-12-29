import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as create from "../support/factories";
import { prisma } from "../support/factories";
import { ids, listed, type Panel, startPanel } from "../support/panel";

let panel: Panel;
let product: Awaited<ReturnType<typeof create.product>>;
beforeAll(async () => {
	panel = await startPanel();
	product = await create.product(panel.company, { units: [panel.unit, panel.otherUnit] });
}, 90_000);
afterAll(() => panel?.stop());

interface Unit {
	companyId: string;
	id: string;
}
type Customer = Awaited<ReturnType<typeof create.customer>>;

/** Review of a product bought in the unit. */
async function review(unit: Unit, sold = product, createdAt = new Date()) {
	const customer = await create.customer({ id: unit.companyId });
	const { id: orderId } = await create.order(
		{ customer, unit },
		{ items: [{ product: sold }], status: "entregue" },
	);
	return prisma.productReview.create({
		data: {
			companyId: unit.companyId,
			createdAt,
			customerId: customer.id,
			orderId,
			productId: sold.id,
			rating: 4,
		},
	});
}
const order = (customer: Customer, status = "retirado") =>
	create.order({ customer, unit: panel.unit }, { items: [{ product }], status });
const reviewsOf = (...orderIds: string[]) =>
	prisma.productReview.findMany({ where: { orderId: { in: orderIds } } });

describe("GET /product-reviews", () => {
	const list = "GET /product-reviews";

	test("the owner sees the newest first, of every product or of one, without other companies", async () => {
		const { company, foreign, foreignUnit, otherUnit, owner, unit } = panel;
		const another = await create.product(company, { units: [unit] });
		const [older, newer, other, strange] = [
			await review(unit, product, new Date("2026-01-01")),
			await review(otherUnit, product, new Date("2026-02-01")),
			await review(unit, another, new Date("2026-03-01")),
			await review(foreignUnit, await create.product(foreign, { units: [foreignUnit] })),
		];
		const { body, status } = await owner.call(list);
		expect(status).toBe(200);
		expect(listed(body, older, newer, other, strange)).toEqual(ids(other, newer, older));
		expect(body.find(({ id }: { id: string }) => id === other.id)).toMatchObject({
			customerName: "Maria Silva",
			productTitle: another.title,
			rating: 4,
		});
		const filtered = await owner.call(list, { query: { productId: product.id } });
		expect(listed(filtered.body, older, newer, other)).toEqual(ids(newer, older));
	});

	test("a manager and the filter by unit see the ones of the unit", async () => {
		const { manager, otherUnit, owner, unit } = panel;
		const [here, there] = [await review(unit), await review(otherUnit)];
		expect(listed((await manager.call(list)).body, here, there)).toEqual([here.id]);
		const filtered = await owner.call(list, { query: { unitId: otherUnit.id } });
		expect(listed(filtered.body, here, there)).toEqual([there.id]);
	});

	test("nobody signed in, customers and staff of another unit are refused", async () => {
		const { customer, manager, otherUnit, statuses } = panel;
		expect(await statuses(list, { query: { unitId: otherUnit.id } }, customer, manager)).toEqual([
			401, 403, 403,
		]);
	});
});

describe("POST /product-reviews", () => {
	const rate = "POST /product-reviews";
	const body = (orderId: string, change: object = {}) => ({
		body: { orderId, productId: product.id, rating: 3, slug: panel.company.slug, ...change },
	});

	test("a customer rates each product of an order received, once", async () => {
		const { company, customer } = panel;
		const { id: orderId } = await order(customer.customer);
		expect(await customer.call(rate, body(orderId, { comment: "Bom" }))).toMatchObject({
			body: { comment: "Bom", productTitle: product.title, rating: 3 },
			status: 200,
		});
		const saved = await reviewsOf(orderId);
		expect(saved).toMatchObject([
			{ companyId: company.id, customerId: customer.customer.id, productId: product.id, rating: 3 },
		]);
		expect(await customer.call(rate, body(orderId, { rating: 5 }))).toMatchObject({
			body: { error: "ALREADY_REVIEWED" },
			status: 409,
		});
		expect(await reviewsOf(orderId)).toEqual(saved);
	});

	test("an order not received, a product not bought or an invalid rating saves nothing", async () => {
		const { company, customer } = panel;
		const [waiting, received] = [await order(customer.customer, "pronto"), await order(customer.customer)];
		expect(await customer.call(rate, body(waiting.id))).toMatchObject({
			body: { error: "ORDER_NOT_ELIGIBLE" },
			status: 422,
		});
		const { id: productId } = await create.product(company);
		expect(await customer.call(rate, body(received.id, { productId }))).toMatchObject({
			body: { error: "PRODUCT_NOT_IN_ORDER" },
			status: 422,
		});
		for (const change of [{ rating: 0 }, { rating: 6 }, { comment: "a".repeat(501) }])
			expect((await customer.call(rate, body(received.id, change))).status).toBe(422);
		expect(await reviewsOf(waiting.id, received.id)).toEqual([]);
	});

	test("the order of another customer or of another company does not exist for who asks", async () => {
		const { api, customer, foreign, foreignUnit, visitor } = panel;
		const other = await api.asCustomer();
		const { id: orderId } = await order(other.customer);
		const abroad = await create.customer(foreign, { userId: customer.user.id });
		const strange = await create.order({ customer: abroad, unit: foreignUnit }, { status: "entregue" });
		for (const id of [orderId, strange.id])
			expect(await customer.call(rate, body(id))).toMatchObject({
				body: { error: "ORDER_NOT_FOUND" },
				status: 404,
			});
		expect((await visitor.call(rate, body(orderId))).status).toBe(401);
		expect(await reviewsOf(orderId, strange.id)).toEqual([]);
	});
});
