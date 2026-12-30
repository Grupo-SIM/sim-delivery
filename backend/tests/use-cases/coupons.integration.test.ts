import { beforeAll, describe, expect, test } from "bun:test";
import {
	CreateCoupon,
	DeleteCoupon,
	ListCoupons,
	UpdateCoupon,
	ValidateCoupon,
} from "../../src/modules/coupons/useCases";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

type Company = Awaited<ReturnType<typeof create.company>>;
let company: Company;
let other: Company;
let unit: { id: string };
let otherUnit: { id: string };

beforeAll(async () => {
	[company, other] = await Promise.all([create.company(), create.company()]);
	[unit, otherUnit] = await Promise.all([create.unit(company), create.unit(company)]);
});

let sequence = 0;
const coupon = (data: Partial<Parameters<CreateCoupon["execute"]>[1]> = {}, owner = company) =>
	new CreateCoupon(prisma).execute(owner.id, {
		code: `CUPOM${++sequence}`,
		type: "fixed",
		value: 500,
		...data,
	});
const stored = (id: string) => prisma.coupon.findUniqueOrThrow({ where: { id } });

describe("creating", () => {
	test("the code is stored in upper case and the defaults do not limit its use", async () => {
		const { id } = await coupon({ code: "bemvindo" });
		expect(await stored(id)).toMatchObject({
			active: true,
			code: "BEMVINDO",
			companyId: company.id,
			expiresAt: null,
			maxUses: null,
			minOrderCents: 0,
			unitId: null,
			usedCount: 0,
		});
	});

	test("the expiration is kept as an instant", async () => {
		const { id } = await coupon({ expiresAt: "2030-01-02T03:04:05-03:00" });
		expect((await stored(id)).expiresAt).toEqual(new Date("2030-01-02T06:04:05Z"));
	});

	test("a code is unique in its company whatever its case, and free in another one", async () => {
		const { code } = await coupon();
		await expect(coupon({ code: code.toLowerCase() })).rejects.toMatchObject({ message: "CODE_TAKEN" });
		expect(await coupon({ code }, other)).toMatchObject({ code, companyId: other.id });
		expect(await prisma.coupon.count({ where: { code, companyId: company.id } })).toBe(1);
	});
});

describe("changing", () => {
	test("only the given fields change", async () => {
		const { id } = await coupon({ expiresAt: "2030-01-01T00:00:00Z", maxUses: 3, minOrderCents: 1000 });
		await new UpdateCoupon(prisma).execute(company.id, id, { active: false, value: 900 });
		expect(await stored(id)).toMatchObject({
			active: false,
			expiresAt: new Date("2030-01-01T00:00:00Z"),
			maxUses: 3,
			minOrderCents: 1000,
			value: 900,
		});
	});

	test("the expiration can be moved and removed", async () => {
		const { id } = await coupon({ expiresAt: "2030-01-01T00:00:00Z" });
		const update = new UpdateCoupon(prisma);
		await update.execute(company.id, id, { expiresAt: "2031-01-01T00:00:00Z" });
		expect((await stored(id)).expiresAt).toEqual(new Date("2031-01-01T00:00:00Z"));
		await update.execute(company.id, id, { expiresAt: null });
		expect((await stored(id)).expiresAt).toBeNull();
	});

	test("a new code cannot be the one of another coupon, but its own is accepted in any case", async () => {
		const [first, second] = [await coupon(), await coupon()];
		const update = new UpdateCoupon(prisma);
		await expect(
			update.execute(company.id, second.id, { code: first.code.toLowerCase() }),
		).rejects.toMatchObject({ message: "CODE_TAKEN" });
		expect((await stored(second.id)).code).toBe(second.code);
		await update.execute(company.id, second.id, { code: second.code.toLowerCase() });
		expect((await stored(second.id)).code).toBe(second.code);
		await update.execute(company.id, second.id, { code: "renomeado" });
		expect((await stored(second.id)).code).toBe("RENOMEADO");
	});
});

test("deleting removes the coupon and keeps the orders that used it", async () => {
	const { id } = await coupon();
	const order = await create.order(
		{ customer: await create.customer(company), unit },
		{ couponId: id, discountCents: 500 },
	);
	await new DeleteCoupon(prisma).execute(company.id, id);
	expect(await prisma.coupon.count({ where: { id } })).toBe(0);
	expect(await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({
		couponId: null,
		discountCents: 500,
	});
});

test("a coupon of another company is neither listed, changed nor deleted", async () => {
	const foreign = await coupon({}, other);
	await expect(new UpdateCoupon(prisma).execute(company.id, foreign.id, { value: 1 })).rejects.toMatchObject({
		message: "COUPON_NOT_FOUND",
	});
	await expect(new DeleteCoupon(prisma).execute(company.id, foreign.id)).rejects.toMatchObject({
		message: "COUPON_NOT_FOUND",
	});
	expect(await stored(foreign.id)).toMatchObject({ value: 500 });
	const listed = await new ListCoupons(prisma).execute(company.id);
	expect(listed.length).toBeGreaterThan(0);
	expect(listed.every(({ companyId }) => companyId === company.id)).toBe(true);
});

test("someone restricted to units sees their coupons and the company-wide ones", async () => {
	const [general, mine, theirs] = [
		await coupon(),
		await coupon({ unitId: unit.id }),
		await coupon({ unitId: otherUnit.id }),
	];
	const ids = (await new ListCoupons(prisma).execute(company.id, [unit.id])).map(({ id }) => id);
	expect(ids).toContain(general.id);
	expect(ids).toContain(mine.id);
	expect(ids).not.toContain(theirs.id);
});

test("someone restricted to units changes and deletes only those, and nobody uses a foreign unit", async () => {
	const [mine, theirs] = [await coupon({ unitId: unit.id }), await coupon({ unitId: otherUnit.id })];
	const [update, remove] = [new UpdateCoupon(prisma), new DeleteCoupon(prisma)];
	await expect(update.execute(company.id, theirs.id, { value: 1 }, [unit.id])).rejects.toThrow(
		"COUPON_NOT_FOUND",
	);
	await expect(remove.execute(company.id, theirs.id, [unit.id])).rejects.toThrow("COUPON_NOT_FOUND");
	const foreign = await create.unit(other);
	await expect(update.execute(company.id, mine.id, { unitId: foreign.id })).rejects.toThrow("UNIT_NOT_FOUND");
	await expect(coupon({ unitId: foreign.id })).rejects.toThrow("UNIT_NOT_FOUND");
	expect(await stored(theirs.id)).toMatchObject({ value: 500 });
	expect(await stored(mine.id)).toMatchObject({ unitId: unit.id });
	await update.execute(company.id, mine.id, { value: 700 }, [unit.id]);
	expect(await stored(mine.id)).toMatchObject({ value: 700 });
	await remove.execute(company.id, mine.id, [unit.id]);
	expect(await prisma.coupon.count({ where: { id: { in: [mine.id, theirs.id] } } })).toBe(1);
});

test("active coupons come first and inactive ones last, the newest first in each group", async () => {
	const owner = await create.company();
	for (const [code, active, day] of [
		["PAUSADO-NOVO", false, 4],
		["ATIVO-ANTIGO", true, 1],
		["PAUSADO-ANTIGO", false, 2],
		["ATIVO-NOVO", true, 3],
	] as const) {
		const { id } = await coupon({ active, code }, owner);
		await prisma.coupon.update({ data: { createdAt: new Date(2030, 0, day) }, where: { id } });
	}
	expect((await new ListCoupons(prisma).execute(owner.id)).map(({ code }) => code)).toEqual([
		"ATIVO-NOVO",
		"ATIVO-ANTIGO",
		"PAUSADO-NOVO",
		"PAUSADO-ANTIGO",
	]);
});

test("without a company nothing can be managed", async () => {
	const { id } = await coupon();
	for (const attempt of [
		() => new CreateCoupon(prisma).execute(null, { code: "X", type: "fixed", value: 1 }),
		() => new UpdateCoupon(prisma).execute(null, id, { value: 1 }),
		() => new DeleteCoupon(prisma).execute(null, id),
		() => new ListCoupons(prisma).execute(null),
	])
		await expect(attempt()).rejects.toMatchObject({ message: "NO_COMPANY" });
	expect(await stored(id)).toMatchObject({ value: 500 });
});

describe("scope and per-customer limit", () => {
	const validate = (data: Partial<Parameters<ValidateCoupon["execute"]>[0]> & { code: string }) =>
		new ValidateCoupon(prisma).execute({
			orderSubtotal: 2000,
			slug: company.slug,
			unitId: unit.id,
			...data,
		});

	test("scope targets belong to the company and are stored on create and update", async () => {
		const [category, otherCategory, product, otherProduct] = await Promise.all([
			prisma.category.create({ data: { companyId: company.id, name: "Doces" } }),
			prisma.category.create({ data: { companyId: other.id, name: "Alheia" } }),
			create.product(company),
			create.product(other),
		]);
		const created = await coupon({
			categoryIds: [category.id],
			maxUsesPerCustomer: 2,
			productIds: [product.id],
		});
		expect(await stored(created.id)).toMatchObject({
			categoryIds: [category.id],
			maxUsesPerCustomer: 2,
			productIds: [product.id],
		});
		await expect(coupon({ categoryIds: [otherCategory.id] })).rejects.toMatchObject({
			message: "CATEGORY_NOT_FOUND",
		});
		await expect(coupon({ productIds: [otherProduct.id] })).rejects.toMatchObject({
			message: "PRODUCT_NOT_FOUND",
		});
		const update = new UpdateCoupon(prisma);
		await expect(
			update.execute(company.id, created.id, { categoryIds: [otherCategory.id] }),
		).rejects.toMatchObject({
			message: "CATEGORY_NOT_FOUND",
		});
		await expect(
			update.execute(company.id, created.id, { productIds: [otherProduct.id] }),
		).rejects.toMatchObject({
			message: "PRODUCT_NOT_FOUND",
		});
		await update.execute(company.id, created.id, {
			categoryIds: [],
			maxUsesPerCustomer: null,
			productIds: [],
		});
		expect(await stored(created.id)).toMatchObject({
			categoryIds: [],
			maxUsesPerCustomer: null,
			productIds: [],
		});
	});

	test("validation requires an item in the product or effective category scope", async () => {
		const [category, otherCategory] = await Promise.all([
			prisma.category.create({ data: { companyId: company.id, name: "Doces" } }),
			prisma.category.create({ data: { companyId: company.id, name: "Salgados" } }),
		]);
		const [inScope, inherited, replaced] = await Promise.all([
			create.product(company, { units: [unit] }),
			create.product(company, { units: [unit] }),
			create.product(company, { units: [unit] }),
		]);
		await prisma.productCategory.create({
			data: { categoryId: category.id, productId: inherited.id },
		});
		await prisma.unitProduct.update({
			data: {
				categories: { create: { categoryId: otherCategory.id } },
				categoriesOverridden: true,
			},
			where: { id: replaced.unitProducts[0]!.id },
		});
		const byProduct = await coupon({ productIds: [inScope.id] });
		const item = (product: { unitProducts: { id: string }[] }) => ({
			items: [{ unitProductId: product.unitProducts[0]!.id }],
		});
		expect(await validate({ code: byProduct.code, ...item(inScope) })).toMatchObject({
			couponId: byProduct.id,
		});
		await expect(validate({ code: byProduct.code, ...item(inherited) })).rejects.toMatchObject({
			message: "COUPON_OUT_OF_SCOPE",
		});
		await expect(validate({ code: byProduct.code })).rejects.toMatchObject({
			message: "COUPON_OUT_OF_SCOPE",
		});

		const byCategory = await coupon({ categoryIds: [category.id] });
		expect(await validate({ code: byCategory.code, ...item(inherited) })).toMatchObject({
			couponId: byCategory.id,
		});
		await expect(validate({ code: byCategory.code, ...item(replaced) })).rejects.toMatchObject({
			message: "COUPON_OUT_OF_SCOPE",
		});
	});

	test("validation counts only the customer's live orders for the per-customer limit", async () => {
		const limited = await coupon({ maxUsesPerCustomer: 1 });
		const [first, second] = [await create.customer(company), await create.customer(company)];
		for (const status of ["cancelado", "falta_de_pagamento"])
			await create.order({ customer: first, unit }, { couponId: limited.id, status });
		expect(await validate({ code: limited.code, customerId: first.id })).toMatchObject({
			couponId: limited.id,
		});
		await create.order({ customer: first, unit }, { couponId: limited.id, status: "entregue" });
		await expect(validate({ code: limited.code, customerId: first.id })).rejects.toMatchObject({
			message: "COUPON_EXHAUSTED",
		});
		expect(await validate({ code: limited.code, customerId: second.id })).toMatchObject({
			couponId: limited.id,
		});
		// Without an identified customer (a public visitor) only the total limits apply here.
		expect(await validate({ code: limited.code })).toMatchObject({ couponId: limited.id });
	});
});

describe("validating at checkout", () => {
	const validate = (code: string, orderSubtotal = 2000, slug = company.slug) =>
		new ValidateCoupon(prisma).execute({ code, orderSubtotal, slug, unitId: unit.id });

	test("the discount is a percentage of the subtotal or the fixed value, never above the subtotal", async () => {
		const percent = await coupon({ type: "percent", value: 15 });
		expect(await validate(percent.code.toLowerCase(), 1990)).toEqual({
			couponId: percent.id,
			discountCents: 299,
			type: "percent",
			value: 15,
		});
		const fixed = await coupon({ value: 500 });
		expect(await validate(fixed.code, 501)).toMatchObject({ discountCents: 500 });
		expect(await validate(fixed.code, 499)).toMatchObject({ discountCents: 499 });
	});

	test("a percentage above 100 discounts the subtotal and nothing more", async () => {
		const { code } = await coupon({ type: "percent", value: 150 });
		expect(await validate(code, 2000)).toMatchObject({ discountCents: 2000 });
	});

	test("the minimum order is accepted exactly and refused one cent below", async () => {
		const { code } = await coupon({ minOrderCents: 2000 });
		expect(await validate(code, 2000)).toMatchObject({ discountCents: 500 });
		await expect(validate(code, 1999)).rejects.toMatchObject({ message: "ORDER_TOO_SMALL" });
	});

	test("the last use is accepted and the next one refused", async () => {
		const { code, id } = await coupon({ maxUses: 2 });
		await prisma.coupon.update({ data: { usedCount: 1 }, where: { id } });
		expect(await validate(code)).toMatchObject({ couponId: id });
		await prisma.coupon.update({ data: { usedCount: 2 }, where: { id } });
		await expect(validate(code)).rejects.toMatchObject({ message: "COUPON_EXHAUSTED" });
	});

	test("expired, inactive and out-of-scope coupons are refused", async () => {
		const expired = await coupon({ expiresAt: new Date(Date.now() - 1000).toISOString() });
		await expect(validate(expired.code)).rejects.toMatchObject({ message: "COUPON_EXPIRED" });
		const valid = await coupon({ expiresAt: new Date(Date.now() + 60_000).toISOString(), unitId: unit.id });
		expect(await validate(valid.code)).toMatchObject({ couponId: valid.id });
		for (const { code } of [
			await coupon({ active: false }),
			await coupon({ unitId: otherUnit.id }),
			await coupon({}, other),
		])
			await expect(validate(code)).rejects.toMatchObject({ message: "COUPON_NOT_FOUND" });
		await expect(validate(valid.code, 2000, "empresa-inexistente")).rejects.toMatchObject({
			message: "COMPANY_NOT_FOUND",
		});
	});
});
