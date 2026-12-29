import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as create from "../support/factories";
import { prisma } from "../support/factories";
import { ids, listed, type Panel, startPanel } from "../support/panel";

let panel: Panel;
beforeAll(async () => {
	panel = await startPanel();
}, 90_000);
afterAll(() => panel?.stop());

interface Unit {
	companyId: string;
	id: string;
}
type Customer = Awaited<ReturnType<typeof create.customer>>;

/** Review of a delivered order of the unit. */
async function review(unit: Unit, createdAt = new Date()) {
	const customer = await create.customer({ id: unit.companyId });
	const { id: orderId } = await create.order({ customer, unit }, { status: "entregue" });
	return prisma.review.create({
		data: { companyId: unit.companyId, createdAt, customerId: customer.id, orderId, rating: 4 },
	});
}
const order = (customer: Customer, status = "entregue") =>
	create.order({ customer, unit: panel.unit }, { status });
const reviewOf = (orderId: string) => prisma.review.findUnique({ where: { orderId } });

describe("GET /reviews", () => {
	const list = "GET /reviews";

	test("the owner sees the newest first, without other companies", async () => {
		const { foreignUnit, otherUnit, owner, unit } = panel;
		const [older, newer, strange] = [
			await review(unit, new Date("2026-01-01")),
			await review(otherUnit, new Date("2026-02-01")),
			await review(foreignUnit),
		];
		const { body, status } = await owner.call(list);
		expect(status).toBe(200);
		expect(listed(body, older, newer, strange)).toEqual(ids(newer, older));
		expect(body.find(({ id }: { id: string }) => id === newer.id)).toMatchObject({
			customerName: "Maria Silva",
			orderId: newer.orderId,
			rating: 4,
		});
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

describe("POST /reviews", () => {
	const rate = "POST /reviews";
	const body = (orderId: string, change: object = {}) => ({
		body: { comment: "Chegou quente", orderId, rating: 5, slug: panel.company.slug, ...change },
	});

	test("a customer rates an order received, once", async () => {
		const { company, customer } = panel;
		const { id: orderId } = await order(customer.customer);
		expect(await customer.call(rate, body(orderId))).toMatchObject({
			body: { comment: "Chegou quente", orderId, rating: 5 },
			status: 200,
		});
		const saved = await reviewOf(orderId);
		expect(saved).toMatchObject({ companyId: company.id, customerId: customer.customer.id, rating: 5 });
		expect(await customer.call(rate, body(orderId, { rating: 1 }))).toMatchObject({
			body: { error: "ALREADY_REVIEWED" },
			status: 409,
		});
		expect(await reviewOf(orderId)).toEqual(saved);
	});

	test("an order not received, or an invalid rating, saves nothing", async () => {
		const { customer } = panel;
		const { id: orderId } = await order(customer.customer, "saiu_para_entrega");
		expect(await customer.call(rate, body(orderId))).toMatchObject({
			body: { error: "ORDER_NOT_ELIGIBLE" },
			status: 422,
		});
		const received = await order(customer.customer);
		for (const change of [{ rating: 0 }, { rating: 6 }, { rating: 4.5 }, { comment: "a".repeat(501) }])
			expect((await customer.call(rate, body(received.id, change))).status).toBe(422);
		expect(await prisma.review.count({ where: { orderId: { in: [orderId, received.id] } } })).toBe(0);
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
		expect(await prisma.review.count({ where: { orderId: { in: [orderId, strange.id] } } })).toBe(0);
	});
});
