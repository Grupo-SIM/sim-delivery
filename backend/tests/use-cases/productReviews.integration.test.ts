import { expect, test } from "bun:test";
import { CreateProductReview, ListProductReviews } from "../../src/modules/productReviews/useCases";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

async function store() {
	const company = await create.company();
	const unit = await create.unit(company);
	const [product, side] = [await create.product(company), await create.product(company)];
	const customer = await create.customer(company, { user: { name: "Maria" } });
	const order = await create.order(
		{ customer, unit },
		{ items: [{ product }, { product: side }], status: "entregue" },
	);
	const input = {
		comment: "Saboroso",
		companyId: company.id,
		customerId: customer.id,
		orderId: order.id,
		productId: product.id,
		rating: 4,
		slug: company.slug,
	};
	return { company, customer, input, product, side, unit };
}

test("each product of an order is reviewed once, even with simultaneous requests", async () => {
	const { input, product, side } = await store();
	const review = new CreateProductReview(prisma);
	const results = await Promise.allSettled([1, 2, 3].map(() => review.execute(input)));
	const [created, ...refused] = results.sort((a, b) => a.status.localeCompare(b.status));
	expect(created).toMatchObject({ value: { customerName: "Maria", productTitle: product.title, rating: 4 } });
	expect(refused).toMatchObject([1, 2].map(() => ({ reason: { message: "ALREADY_REVIEWED" } })));
	await review.execute({ ...input, productId: side.id });
	expect(
		(await prisma.productReview.findMany({ where: { orderId: input.orderId } }))
			.map(row => row.productId)
			.sort(),
	).toEqual([product.id, side.id].sort());
});

test("nobody reviews through the order of another customer or company", async () => {
	const { company, input } = await store();
	const stranger = await create.customer(company);
	const other = await store();
	const review = new CreateProductReview(prisma);
	await expect(review.execute({ ...input, customerId: stranger.id })).rejects.toThrow("ORDER_NOT_FOUND");
	await expect(review.execute({ ...input, companyId: other.company.id })).rejects.toThrow("ORDER_NOT_FOUND");
	await expect(review.execute({ ...input, productId: other.product.id })).rejects.toThrow(
		"PRODUCT_NOT_IN_ORDER",
	);
	expect(await prisma.productReview.count({ where: { orderId: input.orderId } })).toBe(0);
});

test("the lowest and highest ratings are accepted, and a customer without a name is shown without one", async () => {
	const { company, input, side } = await store();
	await prisma.user.updateMany({
		data: { name: null },
		where: { customers: { some: { id: input.customerId } } },
	});
	const review = new CreateProductReview(prisma);
	expect(await review.execute({ ...input, comment: undefined, rating: 1 })).toMatchObject({
		comment: null,
		customerName: "",
		rating: 1,
	});
	expect(await review.execute({ ...input, productId: side.id, rating: 5 })).toMatchObject({ rating: 5 });
	expect(await new ListProductReviews(prisma).execute(company.id, {})).toMatchObject([
		{ customerName: "" },
		{ customerName: "" },
	]);
});

test("the database failure behind a review is not reported as a duplicate", async () => {
	const { input } = await store();
	for (const reason of [new Error("connection lost"), "connection lost", null, { code: "P2024" }]) {
		const broken = prisma.$extends({
			query: {
				productReview: {
					create: async () => {
						throw reason;
					},
				},
			},
		}) as unknown as typeof prisma;
		const outcome = await new CreateProductReview(broken).execute(input).then(
			() => "created",
			error => ({ error }),
		);
		expect(outcome).toEqual({ error: reason });
	}
});

test("the panel lists the newest first, by company, product and unit", async () => {
	const { company, customer, input, product, side } = await store();
	const secondUnit = await create.unit(company);
	const later = await create.order(
		{ customer, unit: secondUnit },
		{ items: [{ product }], status: "retirado" },
	);
	const other = await store();
	const review = new CreateProductReview(prisma);
	const first = await review.execute(input);
	const second = await review.execute({ ...input, productId: side.id });
	const third = await review.execute({ ...input, orderId: later.id });
	const foreign = await review.execute(other.input);
	const list = async (...args: Parameters<ListProductReviews["execute"]>) =>
		(await new ListProductReviews(prisma).execute(...args)).map(({ id }) => id);

	expect(await list(company.id, {})).toEqual([third.id, second.id, first.id]);
	expect(await list(company.id, { productId: product.id })).toEqual([third.id, first.id]);
	expect(await list(company.id, { productId: product.id }, [secondUnit.id])).toEqual([third.id]);
	expect(await list(company.id, {}, [])).toEqual([]);
	expect(await list(null, {})).toEqual(expect.arrayContaining([first.id, foreign.id]));
});
