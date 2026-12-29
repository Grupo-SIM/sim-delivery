import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Api, startApi } from "../support/api";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

let api: Api;
beforeAll(async () => {
	api = await startApi();
}, 90_000);
afterAll(() => api?.stop());

const balance = "GET /cashback/me";

async function credit(
	company: Parameters<typeof create.unit>[0],
	customer: Awaited<ReturnType<typeof create.customer>>,
	amounts: number[],
) {
	const { id: orderId } = await create.order({ customer, unit: await create.unit(company) });
	await prisma.cashbackLedger.createMany({
		data: amounts.map(amount => ({
			amount,
			customerId: customer.id,
			orderId,
			type: amount > 0 ? "accrual" : "redemption",
		})),
	});
}

test("the balance is what was earned minus what was used, in the store asked", async () => {
	const other = await create.company();
	const { call, customer, user } = await api.asCustomer();
	const elsewhere = await create.customer(other, { userId: user.id });
	await credit(api.company, customer, [500, 300, -200]);
	await credit(other, elsewhere, [70]);
	await credit(api.company, await create.customer(api.company), [9000]);
	const inStore = async (slug: string) => (await call(balance, { query: { slug } })).body;
	expect(await inStore(api.company.slug)).toEqual({ balanceCents: 600 });
	expect(await inStore(other.slug)).toEqual({ balanceCents: 70 });
});

test("whoever has no credit, or never bought here, has zero", async () => {
	const query = { slug: api.company.slug };
	const customer = await api.asCustomer();
	expect((await customer.call(balance, { query })).body).toEqual({ balanceCents: 0 });
	const { user } = await create.customer(await create.company());
	const outsider = await api.signIn(user.email);
	expect((await outsider.call(balance, { query })).body).toEqual({ balanceCents: 0 });
});

test("the store must exist, and nobody signed in is refused", async () => {
	const { call } = await api.asCustomer();
	expect((await call(balance)).status).toBe(422);
	expect(await call(balance, { query: { slug: "nenhuma" } })).toMatchObject({
		body: { error: "COMPANY_NOT_FOUND" },
		status: 404,
	});
	expect((await api.visitor.call(balance, { query: { slug: api.company.slug } })).status).toBe(401);
});
