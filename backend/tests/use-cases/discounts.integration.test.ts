import { beforeAll, describe, expect, test } from "bun:test";
import {
	CreateDiscount,
	DeleteDiscount,
	ListDiscounts,
	UpdateDiscount,
} from "../../src/modules/discounts/useCases";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

type Company = Awaited<ReturnType<typeof create.company>>;
let company: Company;
let other: Company;
let unit: Awaited<ReturnType<typeof create.unit>>;
let otherUnit: typeof unit;

beforeAll(async () => {
	[company, other] = await Promise.all([create.company(), create.company()]);
	[unit, otherUnit] = await Promise.all([create.unit(company), create.unit(company)]);
});

const discount = (data: Partial<Parameters<CreateDiscount["execute"]>[1]> = {}, owner = company) =>
	new CreateDiscount(prisma).execute(owner.id, {
		kind: "real",
		name: "Terça em dobro",
		type: "percent",
		value: 10,
		...data,
	});
const stored = (id: string) => prisma.discount.findUniqueOrThrow({ where: { id } });
const START = "2030-01-01T12:00:00Z";
const END = "2030-01-31T12:00:00Z";

describe("creating", () => {
	test("belongs to the company and keeps its targets and period", async () => {
		const { id } = await discount({ endsAt: END, productIds: ["p1"], startsAt: START, unitIds: [unit.id] });
		expect(await stored(id)).toMatchObject({
			active: true,
			companyId: company.id,
			endsAt: new Date(END),
			productIds: ["p1"],
			startsAt: new Date(START),
			unitIds: [unit.id],
		});
		expect(await stored((await discount()).id)).toMatchObject({ endsAt: null, startsAt: null });
	});

	test("a percentage goes up to 99, while a fixed value may be higher", async () => {
		expect(await discount({ value: 99 })).toMatchObject({ value: 99 });
		await expect(discount({ value: 100 })).rejects.toThrow("INVALID_DISCOUNT_VALUE");
		expect(await discount({ type: "fixed", value: 100 })).toMatchObject({ value: 100 });
	});

	test("the period has to end after it starts", async () => {
		await expect(discount({ endsAt: START, startsAt: START })).rejects.toThrow("INVALID_DISCOUNT_PERIOD");
		await expect(discount({ endsAt: START, startsAt: END })).rejects.toThrow("INVALID_DISCOUNT_PERIOD");
	});

	test("needs a company", async () => {
		await expect(
			new CreateDiscount(prisma).execute(null, { kind: "real", name: "X", type: "fixed", value: 1 }),
		).rejects.toThrow("NO_COMPANY");
	});
});

describe("changing", () => {
	const update = (id: string, data: Parameters<UpdateDiscount["execute"]>[2], owner = company) =>
		new UpdateDiscount(prisma).execute(owner.id, id, data);

	test("omitted dates stay, null removes them and new ones replace them", async () => {
		const { id } = await discount({ endsAt: END, startsAt: START });
		await update(id, { value: 20 });
		expect(await stored(id)).toMatchObject({
			endsAt: new Date(END),
			startsAt: new Date(START),
			value: 20,
		});
		await update(id, { endsAt: "2030-02-01T00:00:00Z", startsAt: "2030-01-02T00:00:00Z" });
		expect(await stored(id)).toMatchObject({
			endsAt: new Date("2030-02-01T00:00:00Z"),
			startsAt: new Date("2030-01-02T00:00:00Z"),
		});
		await update(id, { endsAt: null, startsAt: null });
		expect(await stored(id)).toMatchObject({ endsAt: null, startsAt: null });
	});

	test("is validated together with what is already stored", async () => {
		const fixed = await discount({ endsAt: END, startsAt: START, type: "fixed", value: 500 });
		await expect(update(fixed.id, { type: "percent" })).rejects.toThrow("INVALID_DISCOUNT_VALUE");
		await expect(update(fixed.id, { endsAt: "2029-12-31T00:00:00Z" })).rejects.toThrow(
			"INVALID_DISCOUNT_PERIOD",
		);
		await update(fixed.id, { type: "percent", value: 50 });
		await expect(update(fixed.id, { value: 100 })).rejects.toThrow("INVALID_DISCOUNT_VALUE");
		expect(await stored(fixed.id)).toMatchObject({ endsAt: new Date(END), type: "percent", value: 50 });
	});
});

test("a discount of another company is neither listed, changed nor deleted", async () => {
	const foreign = await discount({}, other);
	await expect(new UpdateDiscount(prisma).execute(company.id, foreign.id, { value: 1 })).rejects.toThrow(
		"DISCOUNT_NOT_FOUND",
	);
	await expect(new DeleteDiscount(prisma).execute(company.id, foreign.id)).rejects.toThrow(
		"DISCOUNT_NOT_FOUND",
	);
	expect(await stored(foreign.id)).toMatchObject({ value: 10 });
	const listed = await new ListDiscounts(prisma).execute(company.id);
	expect(listed.length).toBeGreaterThan(0);
	expect(listed.every(({ companyId }) => companyId === company.id)).toBe(true);
});

test("someone restricted to units sees the discounts of those units and of every unit", async () => {
	const [everywhere, mine, theirs] = [
		await discount(),
		await discount({ unitIds: [unit.id, otherUnit.id] }),
		await discount({ unitIds: [otherUnit.id] }),
	];
	const ids = (await new ListDiscounts(prisma).execute(company.id, [unit.id])).map(({ id }) => id);
	expect(ids).toContain(everywhere.id);
	expect(ids).toContain(mine.id);
	expect(ids).not.toContain(theirs.id);
});

test("someone restricted to units changes and deletes only their own units' discounts", async () => {
	const [mine, shared, theirs, everywhere] = [
		await discount({ unitIds: [unit.id] }),
		await discount({ unitIds: [unit.id, otherUnit.id] }),
		await discount({ unitIds: [otherUnit.id] }),
		await discount(),
	];
	const [update, remove] = [new UpdateDiscount(prisma), new DeleteDiscount(prisma)];
	for (const id of [shared.id, theirs.id, everywhere.id]) {
		await expect(update.execute(company.id, id, { value: 1 }, [unit.id])).rejects.toThrow(
			"DISCOUNT_NOT_FOUND",
		);
		await expect(remove.execute(company.id, id, [unit.id])).rejects.toThrow("DISCOUNT_NOT_FOUND");
	}
	await update.execute(company.id, mine.id, { value: 40 }, [unit.id]);
	expect(await stored(mine.id)).toMatchObject({ unitIds: [unit.id], value: 40 });
	await expect(
		update.execute(company.id, mine.id, { unitIds: [unit.id, otherUnit.id] }, [unit.id]),
	).rejects.toThrow("FORBIDDEN");
	await remove.execute(company.id, mine.id, [unit.id]);
	expect(
		await prisma.discount.count({ where: { id: { in: [mine.id, shared.id, theirs.id, everywhere.id] } } }),
	).toBe(3);
});

test("a discount reaches only units of its company", async () => {
	const foreign = await create.unit(other);
	await expect(discount({ unitIds: [unit.id, foreign.id] })).rejects.toThrow("UNIT_NOT_FOUND");
	const { id } = await discount();
	await expect(new UpdateDiscount(prisma).execute(company.id, id, { unitIds: [foreign.id] })).rejects.toThrow(
		"UNIT_NOT_FOUND",
	);
	expect(await stored(id)).toMatchObject({ unitIds: [] });
});

test("a superAdmin without a chosen company manages the discounts of all of them", async () => {
	const [first, second] = [await discount(), await discount({}, other)];
	const ids = (await new ListDiscounts(prisma).execute(null)).map(({ id }) => id);
	expect(ids).toContain(first.id);
	expect(ids).toContain(second.id);
	expect(await new UpdateDiscount(prisma).execute(null, second.id, { value: 30 })).toMatchObject({
		companyId: other.id,
		value: 30,
	});
	await new DeleteDiscount(prisma).execute(null, second.id);
	expect(await prisma.discount.count({ where: { id: { in: [first.id, second.id] } } })).toBe(1);
});
