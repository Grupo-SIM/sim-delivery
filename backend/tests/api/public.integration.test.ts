import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Api, startApi } from "../support/api";
import * as create from "../support/factories";
import { prisma } from "../support/factories";
import { useSimIntPay } from "../support/simintpay";

type Company = Awaited<ReturnType<typeof create.company>>;
type Unit = Awaited<ReturnType<typeof create.unit>>;

let api: Api;
let other: Company;
let unit: Unit;
let otherUnit: Unit;
beforeAll(async () => {
	api = await startApi();
	useSimIntPay(api, { buyerFeeCents: 99 });
	other = await create.company();
	unit = await create.unit(api.company, { deliveryFee: 500, slug: "centro" });
	// Same slug in both companies: a query without the company would pick the wrong one.
	otherUnit = await create.unit(other, { deliveryFee: 900, slug: "centro" });
}, 90_000);
afterAll(() => api?.stop());

const names = (units: { name: string }[]) => units.map(({ name }) => name);

describe("GET /public/units", () => {
	const list = async (slug?: string) => {
		const { body, status } = await api.visitor.call("GET /public/units", { query: { slug } });
		return { body, status };
	};

	test("lists the units of the store, the oldest first, with or without its slug", async () => {
		const second = await create.unit(api.company, { isOpenManual: false });
		const { body } = await list();
		expect(names(body)).toEqual([unit.name, second.name]);
		expect(body).toMatchObject([{ deliveryFee: 500, isOpenNow: true, slug: "centro" }, { isOpenNow: false }]);
		expect(body[0].fees).toMatchObject([{ applicationScope: "order", fixedValue: 99 }]);
		expect((await list(api.company.slug)).body).toEqual(body);
		await prisma.unit.delete({ where: { id: second.id } });
	});

	test("hides the closed down and the incomplete ones", async () => {
		const hidden = [
			await create.unit(api.company, { active: false }),
			await create.unit(api.company, { cnpj: null }),
		];
		expect(names((await list()).body)).toEqual([unit.name]);
		await prisma.unit.deleteMany({ where: { id: { in: hidden.map(({ id }) => id) } } });
	});

	test("another store is only listed by its own slug, and an unknown one has no units", async () => {
		expect(names((await list(other.slug)).body)).toEqual([otherUnit.name]);
		expect(await list("nenhuma")).toEqual({ body: [], status: 200 });
	});

	test("the rating comes from the orders of each unit", async () => {
		const customer = await create.customer(api.company);
		for (const rating of [5, 4]) {
			const { id: orderId } = await create.order({ customer, unit }, { status: "entregue" });
			await prisma.review.create({
				data: { companyId: api.company.id, customerId: customer.id, orderId, rating },
			});
		}
		expect((await list()).body).toMatchObject([{ ratingAverage: 4.5, ratingCount: 2 }]);
		expect((await list(other.slug)).body).toMatchObject([{ ratingAverage: null, ratingCount: 0 }]);
	});
});

describe("GET /public/units/{unitSlug}/menu", () => {
	const menu = async (unitSlug: string, slug?: string) => {
		const answer = await api.visitor.call("GET /public/units/{unitSlug}/menu", {
			params: { unitSlug },
			query: { slug },
		});
		return answer.body as { categoryName: string | null; items: { priceCents: number; title: string }[] }[];
	};
	const titles = async (unitSlug: string, slug?: string) =>
		(await menu(unitSlug, slug)).flatMap(({ items }) => items.map(({ title }) => title));

	test("shows what the unit sells, by category in the chosen order and then the rest", async () => {
		const shop = await create.unit(api.company);
		const product = async (title: string, category?: { name: string; position: number }) => {
			const created = await create.product(api.company, { title, units: [shop] });
			if (category) {
				const { id: categoryId } = await prisma.category.create({
					data: { companyId: api.company.id, ...category },
				});
				await prisma.productCategory.create({ data: { categoryId, productId: created.id } });
			}
			return created;
		};
		await product("Avulso");
		await product("Bolo", { name: "Doces", position: 2 });
		await product("Suco", { name: "Bebidas", position: 1 });
		expect(
			(await menu(shop.slug)).map(({ categoryName, items }) => [categoryName, items.map(i => i.title)]),
		).toEqual([
			["Bebidas", ["Suco"]],
			["Doces", ["Bolo"]],
			[null, ["Avulso"]],
		]);
	});

	test("hides paused and sold out products, and those of other units", async () => {
		const [shop, neighbor] = [await create.unit(api.company), await create.unit(api.company)];
		const sold = await create.product(api.company, { title: "À venda", units: [shop] });
		const paused = await create.product(api.company, { title: "Pausado", units: [shop, neighbor] });
		const gone = await create.product(api.company, { title: "Esgotado", units: [shop] });
		await prisma.unitProduct.update({
			data: { available: false },
			where: { id: paused.unitProducts[0]!.id },
		});
		await prisma.unitProduct.update({ data: { stock: 0 }, where: { id: gone.unitProducts[0]!.id } });
		expect(await titles(shop.slug)).toEqual([sold.title]);
		expect(await titles(neighbor.slug)).toEqual([paused.title]);
	});

	test("the price is the one of the unit, with the discount of the company", async () => {
		const shop = await create.unit(api.company);
		const { id, unitProducts } = await create.product(api.company, { units: [shop] });
		await prisma.unitProduct.update({
			data: { priceCentsOverride: 900 },
			where: { id: unitProducts[0]!.id },
		});
		const discount = (companyId: string, value: number) =>
			prisma.discount.create({
				data: { companyId, kind: "real", name: "Promoção", productIds: [id], type: "percent", value },
			});
		await discount(other.id, 90);
		expect((await menu(shop.slug))[0]!.items).toMatchObject([{ priceCents: 900, regularPriceCents: 900 }]);
		await discount(api.company.id, 10);
		expect((await menu(shop.slug))[0]!.items).toMatchObject([{ priceCents: 810, regularPriceCents: 900 }]);
	});

	test("hides options without enough ingredients for the recipe plus their delta", async () => {
		const shop = await create.unit(api.company);
		const product = await create.product(api.company, { title: "Com extras", units: [shop] });
		const group = await prisma.optionGroup.create({
			data: {
				maxSelect: 1,
				name: "Extras",
				options: {
					create: [
						{ name: "Sem extra", sortOrder: 0 },
						{ name: "Muito queijo", sortOrder: 1 },
					],
				},
				priceRule: "sum",
				productId: product.id,
			},
			include: { options: { orderBy: { sortOrder: "asc" } } },
		});
		const cheese = await prisma.inventoryItem.create({
			data: { companyId: api.company.id, name: "Queijo", unit: "gram" },
		});
		await prisma.productRecipeIngredient.create({
			data: { inventoryItemId: cheese.id, productId: product.id, quantity: 100 },
		});
		await prisma.optionRecipeIngredient.create({
			data: { inventoryItemId: cheese.id, optionId: group.options[1]!.id, quantityDelta: 50 },
		});
		await prisma.unitInventoryBalance.create({
			data: { inventoryItemId: cheese.id, quantity: 120, unitId: shop.id },
		});
		const optionsOf = async () => {
			const menu = await api.visitor.call("GET /public/units/{unitSlug}/menu", {
				params: { unitSlug: shop.slug },
			});
			const item = (menu.body as { items: { optionGroups: { options: { name: string }[] }[] }[] }[]).flatMap(
				section => section.items,
			)[0]!;
			return item.optionGroups[0]!.options.map(option => option.name);
		};
		expect(await optionsOf()).toEqual(["Sem extra"]);
		await prisma.unitInventoryBalance.update({
			data: { quantity: 200 },
			where: { unitId_inventoryItemId: { inventoryItemId: cheese.id, unitId: shop.id } },
		});
		expect(await optionsOf()).toEqual(["Sem extra", "Muito queijo"]);
	});

	test("the same address in another store opens its own menu; an unavailable unit has none", async () => {
		const mine = await create.product(api.company, { units: [unit] });
		const theirs = await create.product(other, { units: [otherUnit] });
		expect(await titles("centro")).toEqual([mine.title]);
		expect(await titles("centro", other.slug)).toEqual([theirs.title]);
		const inactive = await create.unit(api.company, { active: false });
		const incomplete = await create.unit(api.company, { cnpj: null });
		await create.product(api.company, { units: [inactive, incomplete] });
		for (const slug of [inactive.slug, incomplete.slug, "nenhuma"]) expect(await menu(slug)).toEqual([]);
	});
});

describe("POST /public/freight/simulate", () => {
	const simulate = async (body: object) => {
		const answer = await api.visitor.call("POST /public/freight/simulate", {
			body: { slug: api.company.slug, unitId: unit.id, ...body },
		});
		return { body: answer.body, status: answer.status };
	};
	const outOfRange = { body: { error: "OUT_OF_DELIVERY_RANGE" }, status: 422 };

	test("charges by distance and, beyond the zones, the flat fee when the unit accepts it", async () => {
		const shop = await create.unit(api.company, { deliveryFee: 500, latitude: -8, longitude: -34 });
		await prisma.deliveryZone.createMany({
			data: [
				{ etaMaxMinutes: 30, etaMinMinutes: 20, fee: 300, radiusKm: 2, unitId: shop.id },
				{ fee: 700, radiusKm: 5, unitId: shop.id },
			],
		});
		// One hundredth of a degree of latitude is about 1.1 km.
		const at = (hundredths: number) =>
			simulate({ latitude: -8 - hundredths / 100, longitude: -34, unitId: shop.id });
		expect(await at(1)).toMatchObject({
			body: { deliveryFee: 300, etaMaxMinutes: 30, etaMinMinutes: 20 },
			status: 200,
		});
		expect((await at(3)).body.deliveryFee).toBe(700);
		expect((await at(10)).body.deliveryFee).toBe(500);
		await prisma.unit.update({ data: { deliveryFeeFallbackEnabled: false }, where: { id: shop.id } });
		expect(await at(10)).toEqual(outOfRange);
	});

	test("charges by neighborhood and refuses the excluded ones", async () => {
		const shop = await create.unit(api.company, { deliveryFee: 500, neighborhoodDeliveryEnabled: true });
		const serve = async (name: string, data: { excluded?: boolean; fee: number }) => {
			const { id: neighborhoodId } = await prisma.neighborhood.create({
				data: { city: "Recife", name, state: "PE" },
			});
			await prisma.unitNeighborhood.create({ data: { neighborhoodId, unitId: shop.id, ...data } });
		};
		await serve("Boa Vista", { fee: 650 });
		await serve("Derby", { excluded: true, fee: 0 });
		const to = (neighborhood: string) => simulate({ neighborhood, unitId: shop.id });
		expect((await to("BOA VISTA")).body).toMatchObject({ deliveryFee: 650, neighborhood: "Boa Vista" });
		expect((await to("Pina")).body.deliveryFee).toBe(500);
		expect(await to("Derby")).toEqual(outOfRange);
	});

	test("a unit hidden from the customers has no freight", async () => {
		const hidden = [
			await create.unit(api.company, { active: false }),
			await create.unit(api.company, { cnpj: null }),
		];
		for (const { id } of hidden)
			expect(await simulate({ unitId: id })).toEqual({ body: { error: "UNIT_NOT_FOUND" }, status: 404 });
	});

	test("the unit must belong to the store, and both must be named", async () => {
		expect(await simulate({ unitId: otherUnit.id })).toMatchObject({ status: 404 });
		expect(await simulate({ slug: "nenhuma" })).toMatchObject({ body: { error: "NO_COMPANY" }, status: 400 });
		expect((await simulate({ unitId: "" })).status).toBe(422);
		expect((await simulate({ latitude: "norte" })).status).toBe(422);
	});
});

describe("POST /public/coupons/validate", () => {
	const coupon = (data: Parameters<typeof create.coupon>[1] = {}, company: Company = api.company) =>
		create.coupon(company, data);
	const validate = async (code: string, data: object = {}) => {
		const answer = await api.visitor.call("POST /public/coupons/validate", {
			body: { code, orderSubtotal: 5000, slug: api.company.slug, unitId: unit.id, ...data },
		});
		return { body: answer.body, status: answer.status };
	};
	const refused = (error: string, status = 422) => ({ body: { error }, status });

	test("tells the discount, whatever the case typed, without spending a use", async () => {
		const percent = await coupon({ maxUses: 1 });
		expect(await validate(percent.code.toLowerCase())).toEqual({
			body: { couponId: percent.id, discountCents: 500, type: "percent", value: 10 },
			status: 200,
		});
		expect((await validate(percent.code)).status).toBe(200);
		expect((await prisma.coupon.findUniqueOrThrow({ where: { id: percent.id } })).usedCount).toBe(0);
		const fixed = await coupon({ type: "fixed", value: 8000 });
		expect((await validate(fixed.code)).body.discountCents).toBe(5000);
	});

	test("refuses the expired, the spent and the order below its minimum", async () => {
		const expired = await coupon({ expiresAt: new Date(Date.now() - 1_000) });
		expect(await validate(expired.code)).toEqual(refused("COUPON_EXPIRED"));
		const spent = await coupon({ maxUses: 2, usedCount: 2 });
		expect(await validate(spent.code)).toEqual(refused("COUPON_EXHAUSTED"));
		const minimum = await coupon({ minOrderCents: 5000 });
		expect((await validate(minimum.code)).status).toBe(200);
		expect(await validate(minimum.code, { orderSubtotal: 4999 })).toEqual(refused("ORDER_TOO_SMALL"));
	});

	test("an inactive coupon, or one of another unit or store, does not exist here", async () => {
		const elsewhere = [
			await coupon({ active: false }),
			await coupon({ unitId: (await create.unit(api.company)).id }),
			await coupon({}, other),
		];
		for (const { code } of elsewhere) expect(await validate(code)).toEqual(refused("COUPON_NOT_FOUND", 404));
		const own = await coupon({ unitId: unit.id });
		expect((await validate(own.code)).status).toBe(200);
	});

	test("scope requires an item of the coupon's product or unit category", async () => {
		const shop = await create.unit(api.company);
		const [scoped, other] = await Promise.all([
			create.product(api.company, { units: [shop] }),
			create.product(api.company, { units: [shop] }),
		]);
		const { code } = await coupon({ productIds: [scoped.id] });
		const ask = (items?: object[]) =>
			api.visitor.call("POST /public/coupons/validate", {
				body: { code, items, orderSubtotal: 5000, slug: api.company.slug, unitId: shop.id },
			});
		expect((await ask([{ unitProductId: scoped.unitProducts[0]!.id }])).status).toBe(200);
		expect(await ask([{ unitProductId: other.unitProducts[0]!.id }])).toMatchObject({
			body: { error: "COUPON_OUT_OF_SCOPE" },
			status: 422,
		});
		expect(await ask()).toMatchObject({ body: { error: "COUPON_OUT_OF_SCOPE" }, status: 422 });
	});

	test("the per-customer limit considers the signed-in customer's live orders", async () => {
		const shop = await create.unit(api.company);
		const limited = await coupon({ maxUsesPerCustomer: 1 });
		const [first, second] = [await api.asCustomer(), await api.asCustomer()];
		await create.order(
			{ customer: first.customer, unit: shop },
			{ couponId: limited.id, status: "entregue" },
		);
		const ask = (caller: { call: typeof api.visitor.call }) =>
			caller.call("POST /public/coupons/validate", {
				body: { code: limited.code, orderSubtotal: 5000, slug: api.company.slug, unitId: shop.id },
			});
		expect(await ask(first)).toMatchObject({ body: { error: "COUPON_EXHAUSTED" }, status: 422 });
		expect((await ask(second)).status).toBe(200);
		expect((await ask(api.visitor)).status).toBe(200);
	});

	test("the same code in two stores gives the discount of each", async () => {
		const { code } = await coupon({ value: 10 });
		await coupon({ code, value: 50 }, other);
		expect((await validate(code)).body.value).toBe(10);
		expect((await validate(code, { slug: other.slug })).body.value).toBe(50);
	});

	test("an incomplete request is refused", async () => {
		const { code } = await coupon();
		expect((await validate("")).status).toBe(422);
		expect((await validate(code, { orderSubtotal: -1 })).status).toBe(422);
		expect((await validate(code, { unitId: undefined })).status).toBe(422);
		expect(await validate(code, { slug: "nenhuma" })).toEqual(refused("COMPANY_NOT_FOUND", 404));
	});
});

describe("public reviews", () => {
	/** One review of the order and one of the product, by a customer of the company. */
	async function reviewed(company: Company, place: Unit, comment: string, createdAt = new Date()) {
		const product = await create.product(company, { units: [place] });
		const customer = await create.customer(company, { user: { name: "Ana Souza" } });
		const order = await create.order({ customer, unit: place }, { items: [{ product }], status: "entregue" });
		const review = {
			comment,
			companyId: company.id,
			createdAt,
			customerId: customer.id,
			orderId: order.id,
			rating: 5,
		};
		await prisma.review.create({ data: review });
		await prisma.productReview.create({ data: { ...review, productId: product.id } });
		return { customer, order, product };
	}
	const comments = (rows: { comment: string }[]) => rows.map(({ comment }) => comment);

	test("GET /public/reviews shows the reviews of the unit, the newest first", async () => {
		const [shop, neighbor] = [await create.unit(api.company), await create.unit(api.company)];
		await reviewed(api.company, shop, "antiga", new Date(Date.now() - 60_000));
		await reviewed(api.company, shop, "nova");
		await reviewed(api.company, neighbor, "vizinha");
		const list = (query: Record<string, string>) => api.visitor.call("GET /public/reviews", { query });
		const { body } = await list({ unitId: shop.id });
		expect(comments(body)).toEqual(["nova", "antiga"]);
		expect(body[0]).toMatchObject({ customerName: "Ana Souza", rating: 5 });
		// Nothing of the customer besides the name.
		expect(JSON.stringify(body)).not.toMatch(/@example\.test|55819/);
		await reviewed(other, otherUnit, "alheia");
		expect((await list({ unitId: otherUnit.id })).body).toEqual([]);
		expect(comments((await list({ slug: other.slug, unitId: otherUnit.id })).body)).toEqual(["alheia"]);
		expect((await list({ slug: "nenhuma", unitId: shop.id })).body).toEqual([]);
		expect((await list({})).status).toBe(422);
	});

	test("GET /public/product-reviews shows the reviews of the product, only in its store", async () => {
		const { product } = await reviewed(api.company, unit, "do produto");
		await reviewed(api.company, unit, "de outro produto");
		const { product: foreign } = await reviewed(other, otherUnit, "alheia");
		const list = (query: Record<string, string>) =>
			api.visitor.call("GET /public/product-reviews", { query });
		const { body } = await list({ productId: product.id });
		expect(comments(body)).toEqual(["do produto"]);
		expect(body).toMatchObject([{ customerName: "Ana Souza", productTitle: product.title }]);
		expect((await list({ productId: foreign.id })).body).toEqual([]);
		expect(comments((await list({ productId: foreign.id, slug: other.slug })).body)).toEqual(["alheia"]);
		expect((await list({})).status).toBe(422);
	});
});
