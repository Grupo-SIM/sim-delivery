import { expect, test } from "bun:test";
import { GetCashbackBalance } from "../../src/modules/cashback/useCases";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

/** A customer of the company whose ledger holds the given entries. */
async function customerWith(company: { id: string }, amounts: number[], userId?: string) {
	const customer = await create.customer(company, userId ? { userId } : {});
	const order = await create.order({ customer, unit: await create.unit(company) });
	await prisma.cashbackLedger.createMany({
		data: amounts.map(amount => ({
			amount,
			customerId: customer.id,
			orderId: order.id,
			type: amount > 0 ? "accrual" : "redemption",
		})),
	});
	return customer;
}
const balance = (userId: string, { slug }: { slug: string }) =>
	new GetCashbackBalance(prisma).execute(userId, slug);

test("the balance of an account belongs to one company and one customer", async () => {
	const [company, other] = [await create.company(), await create.company()];
	const customer = await customerWith(company, [500, -200]);
	await customerWith(company, [70]);
	await customerWith(other, [9000], customer.userId);
	expect(await balance(customer.userId, company)).toEqual({ balanceCents: 300 });
	expect(await balance(customer.userId, other)).toEqual({ balanceCents: 9000 });
});

test("a spent or overdrawn balance is zero, never negative", async () => {
	const company = await create.company();
	for (const amounts of [[], [100, -100], [100, -101]])
		expect(await balance((await customerWith(company, amounts)).userId, company)).toEqual({
			balanceCents: 0,
		});
	expect(await balance((await customerWith(company, [100, -99])).userId, company)).toEqual({
		balanceCents: 1,
	});
});

test("an account that never bought from the company has nothing there", async () => {
	const [company, other] = [await create.company(), await create.company()];
	const { userId } = await customerWith(other, [500]);
	expect(await balance(userId, company)).toEqual({ balanceCents: 0 });
	await expect(balance(userId, { slug: "unknown" })).rejects.toThrow("COMPANY_NOT_FOUND");
});
