import { beforeAll, describe, expect, test } from "bun:test";
import { startPaymentAttempt } from "../../src/modules/payments/useCases/payment-attempts";
import type { PayingCustomerContext } from "../../src/modules/payments/useCases/resolvePayingCustomer";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

describe("payment attempts", () => {
	let context: PayingCustomerContext;
	beforeAll(async () => {
		const company = await create.company();
		const order = await create.order(
			{ customer: await create.customer(company), unit: await create.unit(company) },
			{ buyerFeeTotalCents: 537, subtotal: 10_000 },
		);
		context = { companyId: company.id, order } as unknown as PayingCustomerContext;
	});
	const attempts = () => prisma.paymentAttempt.findMany({ where: { orderId: context.order.id } });

	test("concurrent starts leave one active attempt with the amounts of the order", async () => {
		const results = await Promise.allSettled([
			startPaymentAttempt(prisma, context, "pix"),
			startPaymentAttempt(prisma, context, "pix"),
		]);
		expect(results.some(({ status }) => status === "fulfilled")).toBe(true);
		const rows = await attempts();
		expect(rows).toMatchObject([
			{ amountCents: 10_537, baseAmountCents: 10_000, merchantAmountCents: null, platformFeeCents: null },
		]);
		// The database itself refuses a second active attempt.
		await expect(
			Promise.resolve(prisma.paymentAttempt.create({ data: { ...rows[0]!, id: "duplicate" } })),
		).rejects.toMatchObject({ code: "P2002" });
	});

	test("a failed attempt allows another one and stays as it was", async () => {
		const [failed] = await attempts();
		await prisma.paymentAttempt.update({ data: { state: "failed" }, where: { id: failed!.id } });
		const { attempt, created } = await startPaymentAttempt(prisma, context, "credit_card");
		expect(created).toBe(true);
		expect(attempt.id).not.toBe(failed!.id);
		expect(await prisma.paymentAttempt.findUniqueOrThrow({ where: { id: failed!.id } })).toMatchObject({
			method: "pix",
			state: "failed",
		});
	});
});
