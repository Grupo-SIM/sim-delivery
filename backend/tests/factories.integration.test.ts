import { expect, test } from "bun:test";
import { CreateOrder } from "../src/modules/orders/useCases/CreateOrder";
import { setChargeQuoteSource } from "../src/modules/platformFees/chargeQuote";
import * as create from "./support/factories";
import { PASSWORD, prisma } from "./support/factories";

test("the default store sells: a customer orders by delivery", async () => {
	setChargeQuoteSource({
		quotePayment: async (_merchant, { amountCents }) => ({
			additiveFeeCents: 0,
			additiveRevision: null,
			baseAmountCents: amountCents,
			buyerInterestCents: 0,
			feeMode: "ADDITIVE_ONLY",
			netAmountCents: amountCents,
			sellerFeeCents: 0,
			totalAmountCents: amountCents,
		}),
	});
	try {
		const company = await create.company();
		const unit = await create.unit(company, { deliveryFee: 500 });
		const { unitProducts } = await create.product(company, { units: [unit] });
		const customer = await create.customer(company);
		const { id: addressId } = await create.address(customer);
		const order = await new CreateOrder(prisma).execute(customer.userId, {
			addressId,
			deliveryMethod: "delivery",
			idempotencyKey: crypto.randomUUID(),
			items: [{ quantity: 2, unitProductId: unitProducts[0]!.id }],
			slug: company.slug,
			unitSlug: unit.slug,
		});
		expect(order).toMatchObject({ deliveryFee: 500, subtotal: 2000, total: 2500 });
	} finally {
		setChargeQuoteSource(null);
	}
});

test("orders add up their lines, fees and discounts, and the payment covers the total", async () => {
	const company = await create.company();
	const unit = await create.unit(company);
	const product = await create.product(company, { units: [unit] });
	const order = await create.order(
		{ customer: await create.customer(company), unit },
		{ buyerFeeTotalCents: 50, deliveryFee: 300, discountCents: 150, items: [{ product, quantity: 2 }] },
	);
	expect(order).toMatchObject({ items: [{ quantity: 2, total: 2000 }], subtotal: 2000, total: 2200 });
	expect(await create.payment(order)).toMatchObject({ amount: 2200, status: "pending" });
});

test("staff belong to the company and units, and sign in with the shared password", async () => {
	const company = await create.company();
	const units = [await create.unit(company), await create.unit(company)];
	const { id } = await create.staff(company, "manager", { units: [units[0]!] });
	const user = await prisma.user.findUniqueOrThrow({
		include: { accounts: true, staffUnits: true },
		where: { id },
	});
	expect(user).toMatchObject({
		companyId: company.id,
		role: "manager",
		staffUnits: [{ unitId: units[0]!.id }],
	});
	expect(await Bun.password.verify(PASSWORD, user.accounts[0]!.password!)).toBe(true);
	expect(await create.staff(null, "superAdmin")).toMatchObject({ companyId: null, role: "superAdmin" });
});
