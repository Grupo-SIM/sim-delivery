import { expect, test } from "bun:test";
import { CreateReview, ListReviews } from "../../src/modules/reviews/useCases";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

async function store() {
	const company = await create.company();
	const unit = await create.unit(company);
	const customer = await create.customer(company, { user: { name: "Maria" } });
	const order = await create.order({ customer, unit }, { status: "entregue" });
	const input = {
		comment: "Ótimo",
		companyId: company.id,
		customerId: customer.id,
		orderId: order.id,
		rating: 5,
		slug: company.slug,
	};
	return { company, customer, input, order, unit };
}

test("a customer reviews a completed order once, even with simultaneous requests", async () => {
	const { customer, input, order } = await store();
	const results = await Promise.allSettled([1, 2, 3].map(() => new CreateReview(prisma).execute(input)));
	const [created, ...refused] = results.sort((a, b) => a.status.localeCompare(b.status));
	expect(created).toMatchObject({ status: "fulfilled", value: { customerName: "Maria", rating: 5 } });
	expect(refused).toMatchObject([1, 2].map(() => ({ reason: { message: "ALREADY_REVIEWED" } })));
	expect(await prisma.review.findMany({ where: { orderId: order.id } })).toMatchObject([
		{ comment: "Ótimo", customerId: customer.id, rating: 5 },
	]);
});

test("nobody reviews the order of another customer or company", async () => {
	const { company, input, order } = await store();
	const stranger = await create.customer(company);
	const other = await store();
	const review = new CreateReview(prisma);
	await expect(review.execute({ ...input, customerId: stranger.id })).rejects.toThrow("ORDER_NOT_FOUND");
	await expect(review.execute({ ...input, companyId: other.company.id })).rejects.toThrow("ORDER_NOT_FOUND");
	expect(await prisma.review.count({ where: { orderId: order.id } })).toBe(0);
});

test("a customer without a name is shown without one", async () => {
	const { company, input } = await store();
	await prisma.user.updateMany({
		data: { name: null },
		where: { customers: { some: { id: input.customerId } } },
	});
	expect(await new CreateReview(prisma).execute({ ...input, comment: undefined })).toMatchObject({
		comment: null,
		customerName: "",
	});
	expect(await new ListReviews(prisma).execute(company.id, {})).toMatchObject([{ customerName: "" }]);
});

test("the database failure behind a review is not reported as a duplicate", async () => {
	const { input } = await store();
	const failure = new Error("connection lost");
	for (const reason of [failure, "connection lost", null, { code: "P2024" }]) {
		const broken = prisma.$extends({
			query: {
				review: {
					create: async () => {
						throw reason;
					},
				},
			},
		}) as unknown as typeof prisma;
		const outcome = await new CreateReview(broken).execute(input).then(
			() => "created",
			error => ({ error }),
		);
		expect(outcome).toEqual({ error: reason });
	}
});

test("the panel lists the newest first, by company and unit", async () => {
	const { company, customer, input, unit } = await store();
	const secondUnit = await create.unit(company);
	const later = await create.order({ customer, unit: secondUnit }, { status: "retirado" });
	const other = await store();
	const review = new CreateReview(prisma);
	const first = await review.execute(input);
	const second = await review.execute({ ...input, orderId: later.id });
	const foreign = await review.execute(other.input);
	const list = async (...args: Parameters<ListReviews["execute"]>) =>
		(await new ListReviews(prisma).execute(...args)).map(({ id }) => id);

	expect(await list(company.id, {})).toEqual([second.id, first.id]);
	expect(await list(company.id, { unitId: unit.id })).toEqual([first.id]);
	expect(await list(company.id, {}, [secondUnit.id])).toEqual([second.id]);
	expect(await list(company.id, { unitId: unit.id }, [secondUnit.id])).toEqual([second.id]);
	expect(await list(company.id, {}, [])).toEqual([]);
	expect(await list(null, {})).toEqual(expect.arrayContaining([first.id, second.id, foreign.id]));
});
