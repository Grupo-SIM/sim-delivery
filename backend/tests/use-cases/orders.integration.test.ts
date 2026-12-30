import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { CreateOrderBody } from "../../src/modules/orders/dtos";
import {
	CancelExpiredUnpaidOrders,
	ClaimOrderDraft,
	CloseOrdersDay,
	CreateOrder,
	CreateOrderDraft,
	GetCustomerOrder,
	GetOrderReceipt,
	GetOriginMetrics,
	ListCustomerOrders,
	ListOrders,
	UpdateOrderStatus,
} from "../../src/modules/orders/useCases";
import { ORDER_DRAFT_TTL_MS } from "../../src/modules/orders/useCases/CreateOrderDraft";
import { RefundPayment } from "../../src/modules/payments/useCases";
import { setChargeQuoteSource } from "../../src/modules/platformFees/chargeQuote";
import { setFeeModeSource } from "../../src/modules/platformFees/companyFeeMode";
import { defaultReceiptTemplate } from "../../src/modules/receiptTemplates/defaultReceiptTemplate";
import { SimulateFreight } from "../../src/modules/units/useCases";
import { orderEvents } from "../../src/shared/infra/OrderEvents";
import { PaymentProviderError } from "../../src/shared/infra/paymentProviderError";
import type { SimpayClient } from "../../src/shared/infra/simpay";
import type { WhatsAppSender } from "../../src/shared/infra/whatsapp";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const ago = (ms: number) => new Date(Date.now() - ms);

/** What SimIntPay adds to the base of the next orders. */
let buyerFee = 0;
const quoting: NonNullable<Parameters<typeof setChargeQuoteSource>[0]> = {
	quotePayment: async (_merchant, { amountCents }) => ({
		additiveFeeCents: buyerFee,
		additiveRevision: "rev",
		baseAmountCents: amountCents,
		buyerInterestCents: 0,
		feeMode: "ADDITIVE_ONLY",
		netAmountCents: amountCents,
		sellerFeeCents: 0,
		totalAmountCents: amountCents + buyerFee,
	}),
};
const plainFees = { costs: [], disabledLanes: [], lanes: [], mode: "ADDITIVE_ONLY" as const, version: "1" };
beforeAll(() => {
	setChargeQuoteSource(quoting);
	setFeeModeSource({ companyFees: async () => plainFees });
});
beforeEach(() => {
	buyerFee = 0;
});
afterAll(() => {
	setChargeQuoteSource(null);
	setFeeModeSource(null);
});

/** A store selling one R$ 10,00 product to one customer. */
async function store(
	unitData: Parameters<typeof create.unit>[1] = {},
	companyData: Parameters<typeof create.company>[0] = {},
) {
	const company = await create.company(companyData);
	const unit = await create.unit(company, unitData);
	const product = await create.product(company, { units: [unit] });
	const customer = await create.customer(company);
	const unitProductId = product.unitProducts[0]!.id;
	const body = (data: Partial<CreateOrderBody> = {}): CreateOrderBody => ({
		deliveryMethod: "pickup",
		idempotencyKey: crypto.randomUUID(),
		items: [{ quantity: 1, unitProductId }],
		slug: company.slug,
		unitSlug: unit.slug,
		...data,
	});
	return {
		body,
		company,
		customer,
		order: (data: Partial<CreateOrderBody> = {}) =>
			new CreateOrder(prisma).execute(customer.userId, body(data)),
		product,
		unit,
		unitProductId,
	};
}
type Store = Awaited<ReturnType<typeof store>>;

const orderCount = ({ company }: Store) => prisma.order.count({ where: { companyId: company.id } });

/** Error that refused the order, which must not leave a row behind. */
async function refusal(shop: Store, data: Partial<CreateOrderBody>): Promise<string> {
	const before = await orderCount(shop);
	const outcome = await shop.order(data).then(
		() => "nothing: it was accepted",
		(error: Error) => error.message,
	);
	return (await orderCount(shop)) === before ? outcome : `${outcome}, but the order was saved`;
}

/** Ingredient with stock in the unit, used by the product recipe. */
async function ingredient(shop: Store, data: { cost?: number; perUnit: number; quantity: number }) {
	const item = await prisma.inventoryItem.create({
		data: { companyId: shop.company.id, name: `Insumo ${crypto.randomUUID()}`, unit: "g" },
	});
	await prisma.unitInventoryBalance.create({
		data: {
			averageCostCents: data.cost ?? 0,
			inventoryItemId: item.id,
			quantity: data.quantity,
			unitId: shop.unit.id,
		},
	});
	await prisma.productRecipeIngredient.create({
		data: { inventoryItemId: item.id, productId: shop.product.id, quantity: data.perUnit },
	});
	return async () => {
		const { quantity, reservedQuantity } = await prisma.unitInventoryBalance.findUniqueOrThrow({
			where: { unitId_inventoryItemId: { inventoryItemId: item.id, unitId: shop.unit.id } },
		});
		return { quantity: Number(quantity), reserved: Number(reservedQuantity) };
	};
}

/** Credits come from an earlier order. */
async function credits(shop: Store, { cashback = 0, points = 0 }) {
	const { id: orderId } = await create.order(shop, { createdAt: ago(48 * HOUR), status: "entregue" });
	const base = { customerId: shop.customer.id, orderId };
	if (cashback) await prisma.cashbackLedger.create({ data: { ...base, amount: cashback, type: "accrual" } });
	if (points) await prisma.loyaltyLedger.create({ data: { ...base, amount: points, type: "earn" } });
}

describe("creating an order: where it is delivered", () => {
	async function deliveryStore(data: Parameters<typeof create.unit>[1], address = "Boa Vista") {
		const shop = await store({
			deliveryEtaMaxMinutes: 40,
			deliveryEtaMinMinutes: 30,
			deliveryFee: 500,
			...data,
		});
		const { id: addressId } = await create.address(shop.customer, {
			neighborhood: address,
			zipCode: "50050000",
		});
		return { ...shop, delivery: { addressId, deliveryMethod: "delivery" as const } };
	}
	const serves = async (
		{ unit }: Store,
		name: string,
		data: { etaMaxMinutes?: number; etaMinMinutes?: number; excluded?: boolean; fee: number },
	) => {
		const neighborhood = await prisma.neighborhood.create({
			data: { city: `Recife ${crypto.randomUUID()}`, name, state: "PE" },
		});
		await prisma.unitNeighborhood.create({
			data: { neighborhoodId: neighborhood.id, unitId: unit.id, ...data },
		});
	};

	test("a served neighborhood charges its own fee and time", async () => {
		const shop = await deliveryStore({ neighborhoodDeliveryEnabled: true });
		await serves(shop, "Boa Vista", { etaMaxMinutes: 15, etaMinMinutes: 5, fee: 700 });
		const order = await shop.order(shop.delivery);
		// Preparation takes 10 to 20 minutes.
		expect(await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({
			addressId: shop.delivery.addressId,
			deliveryFee: 700,
			estimatedMaxMinutes: 35,
			estimatedMinMinutes: 15,
			total: 1700,
		});
	});

	test("an excluded neighborhood is refused even with the flat fee enabled", async () => {
		const shop = await deliveryStore({ deliveryFeeFallbackEnabled: true, neighborhoodDeliveryEnabled: true });
		await serves(shop, "Boa Vista", { excluded: true, fee: 0 });
		expect(await refusal(shop, shop.delivery)).toBe("OUT_OF_DELIVERY_RANGE");
	});

	test("a neighborhood without a row pays the flat fee, or is refused when the unit disables it", async () => {
		const withFallback = await deliveryStore({
			deliveryFeeFallbackEnabled: true,
			neighborhoodDeliveryEnabled: true,
		});
		await serves(withFallback, "Derby", { fee: 100 });
		expect(await withFallback.order(withFallback.delivery)).toMatchObject({ deliveryFee: 500, total: 1500 });
		const strict = await deliveryStore({
			deliveryFeeFallbackEnabled: false,
			neighborhoodDeliveryEnabled: true,
		});
		await serves(strict, "Derby", { fee: 100 });
		expect(await refusal(strict, strict.delivery)).toBe("OUT_OF_DELIVERY_RANGE");
	});

	test("the address must exist and belong to this customer", async () => {
		const shop = await deliveryStore({});
		const { id: foreign } = await create.address(await create.customer(shop.company));
		expect(await refusal(shop, { addressId: foreign, deliveryMethod: "delivery" })).toBe(
			"DELIVERY_ADDRESS_REQUIRED",
		);
		await prisma.address.update({ data: { deletedAt: new Date() }, where: { id: shop.delivery.addressId } });
		expect(await refusal(shop, shop.delivery)).toBe("DELIVERY_ADDRESS_REQUIRED");
	});
});

describe("the freight of the order is the one simulated for the same address", () => {
	const STORE = { latitude: -8.05, longitude: -34.9 };
	const NEAR = { latitude: -8.051, longitude: -34.901 };
	const FARTHER = { latitude: -8.1, longitude: -34.9 };
	const AWAY = { latitude: -9, longitude: -36 };
	const DERBY = { neighborhood: "Derby", zipCode: "52010000" };
	const zones = {
		create: [
			{ fee: 800, radiusKm: 10 },
			{ etaMaxMinutes: 15, etaMinMinutes: 5, fee: 300, radiusKm: 3 },
		],
	};
	/** The unit delivers in 30 to 40 minutes for R$ 5,00, unless something closer applies. */
	const flat = { fee: 500, max: 40, min: 30 };
	const byDistance = { ...STORE, deliveryZones: zones };
	const byNeighborhood = { neighborhoodDeliveryEnabled: true };
	const strict = { deliveryFeeFallbackEnabled: false };
	type Freight = { fee: number; max: number; min: number } | "OUT_OF_DELIVERY_RANGE";
	const cases: [string, object, object, Freight][] = [
		["the nearest zone, with its time", byDistance, NEAR, { fee: 300, max: 15, min: 5 }],
		["a wider zone without its own time", byDistance, FARTHER, { ...flat, fee: 800 }],
		[
			"the nearest zone, without the flat fee",
			{ ...byDistance, ...strict },
			NEAR,
			{ fee: 300, max: 15, min: 5 },
		],
		["beyond every zone", byDistance, AWAY, flat],
		["beyond every zone, without the flat fee", { ...byDistance, ...strict }, AWAY, "OUT_OF_DELIVERY_RANGE"],
		["an address without coordinates", byDistance, {}, flat],
		["no coordinates, without the flat fee", { ...byDistance, ...strict }, {}, "OUT_OF_DELIVERY_RANGE"],
		["a unit without coordinates", { deliveryZones: zones }, NEAR, flat],
		["a unit without zones", STORE, NEAR, flat],
		["a unit without zones or flat fee", { ...STORE, ...strict }, NEAR, "OUT_OF_DELIVERY_RANGE"],
		[
			"a served neighborhood, never the zone",
			{ ...byDistance, ...byNeighborhood },
			NEAR,
			{ fee: 700, max: 25, min: 20 },
		],
		["an excluded neighborhood", byNeighborhood, { neighborhood: "Ibura" }, "OUT_OF_DELIVERY_RANGE"],
		["another neighborhood", byNeighborhood, DERBY, flat],
		["another one, without the flat fee", { ...byNeighborhood, ...strict }, DERBY, "OUT_OF_DELIVERY_RANGE"],
	];

	test.each(cases)("%s", async (_, unitData, addressData, expected) => {
		const row = (name: string, data: object) => ({
			fee: 0,
			...data,
			neighborhood: { create: { city: `Recife ${crypto.randomUUID()}`, name, state: "PE" } },
		});
		const shop = await store({
			deliveryEtaMaxMinutes: 40,
			deliveryEtaMinMinutes: 30,
			deliveryFee: 500,
			neighborhoods: {
				create: [
					row("Boa Vista", { etaMaxMinutes: 25, etaMinMinutes: 20, fee: 700 }),
					row("Ibura", { excluded: true }),
				],
			},
			...unitData,
		});
		const address = await create.address(shop.customer, addressData);
		const simulated = await new SimulateFreight(prisma)
			.execute({
				latitude: address.latitude ?? undefined,
				longitude: address.longitude ?? undefined,
				neighborhood: address.neighborhood,
				slug: shop.company.slug,
				unitId: shop.unit.id,
				zipCode: address.zipCode,
			})
			.then(
				({ deliveryFee, etaMaxMinutes, etaMinMinutes }) => ({
					fee: deliveryFee,
					max: etaMaxMinutes,
					min: etaMinMinutes,
				}),
				(error: Error) => error.message,
			);
		expect(simulated).toEqual(expected);

		const delivery = { addressId: address.id, deliveryMethod: "delivery" as const };
		if (typeof expected === "string") {
			expect(await refusal(shop, delivery)).toBe(expected);
			return;
		}
		const { id } = await shop.order(delivery);
		// Preparation takes 10 to 20 minutes.
		expect(await prisma.order.findUniqueOrThrow({ where: { id } })).toMatchObject({
			deliveryFee: expected.fee,
			estimatedMaxMinutes: expected.max + 20,
			estimatedMinMinutes: expected.min + 10,
			total: 1000 + expected.fee,
		});
	});
});

describe("creating an order: what is sold", () => {
	test("an order needs items, a store, and a unit and product of that store", async () => {
		const shop = await store();
		const other = await store();
		expect(await refusal(shop, { items: [] })).toBe("EMPTY_ORDER");
		expect(await refusal(shop, { slug: "nenhuma" })).toBe("COMPANY_NOT_FOUND");
		expect(await refusal(shop, { unitSlug: other.unit.slug })).toBe("UNIT_NOT_FOUND");
		expect(await refusal(shop, { items: [{ quantity: 1, unitProductId: other.unitProductId }] })).toBe(
			"INVALID_ITEM",
		);
		expect(await orderCount(other)).toBe(0);
	});

	test("a unit without the document its orders need cannot sell", async () => {
		const shop = await store({ cnpj: null });
		expect(await refusal(shop, {})).toBe("UNIT_NOT_FOUND");
		await prisma.company.update({ data: { cnpjSource: "COMPANY" }, where: { id: shop.company.id } });
		const { id } = await shop.order();
		expect(await prisma.order.findUniqueOrThrow({ where: { id } })).toMatchObject({
			cnpj: shop.company.cnpj,
		});
	});

	test("the promotional price beats the unit price, which beats the product price", async () => {
		const shop = await store();
		const price = async (data: { priceCentsOverride?: number; promotionalPriceCents?: number }) => {
			await prisma.unitProduct.update({ data, where: { id: shop.unitProductId } });
			return (await shop.order()).subtotal;
		};
		expect(await price({})).toBe(1000);
		expect(await price({ priceCentsOverride: 900 })).toBe(900);
		expect(await price({ promotionalPriceCents: 700 })).toBe(700);
	});

	// An empty window range: from and until one minute apart, twelve hours away from now.
	const closedWindow = () => {
		const at = (offset: number) =>
			new Intl.DateTimeFormat("en-GB", {
				hour: "2-digit",
				hourCycle: "h23",
				minute: "2-digit",
				timeZone: "UTC",
			}).format(new Date(Date.now() + offset));
		return { availableFrom: at(12 * HOUR), availableUntil: at(12 * HOUR + 5 * MINUTE) };
	};
	const always = { availableFrom: null, availableUntil: null };

	test("the product window applies unless the unit replaces it", async () => {
		const shop = await store({ timeZone: "UTC" });
		await prisma.product.update({ data: closedWindow(), where: { id: shop.product.id } });
		expect(await refusal(shop, {})).toBe("INVALID_ITEM");
		await prisma.unitProduct.update({
			data: { ...always, windowOverridden: true },
			where: { id: shop.unitProductId },
		});
		expect(await shop.order()).toMatchObject({ total: 1000 });
		await prisma.unitProduct.update({ data: closedWindow(), where: { id: shop.unitProductId } });
		await prisma.product.update({ data: always, where: { id: shop.product.id } });
		expect(await refusal(shop, {})).toBe("INVALID_ITEM");
	});

	test("a product sells while any of its effective categories is visible", async () => {
		const shop = await store({ timeZone: "UTC" });
		const category = (data: object) =>
			prisma.category.create({
				data: { companyId: shop.company.id, name: `C ${crypto.randomUUID()}`, ...data },
			});
		const [closed, open] = [await category(closedWindow()), await category({})];
		const productId = shop.product.id;
		await prisma.productCategory.create({ data: { categoryId: closed.id, productId } });
		expect(await refusal(shop, {})).toBe("INVALID_ITEM");
		await prisma.productCategory.create({ data: { categoryId: open.id, productId } });
		expect(await shop.order()).toMatchObject({ total: 1000 });
		// The unit replaces the categories with the closed one only.
		await prisma.unitProduct.update({
			data: { categories: { create: { categoryId: closed.id } }, categoriesOverridden: true },
			where: { id: shop.unitProductId },
		});
		expect(await refusal(shop, {})).toBe("INVALID_ITEM");
	});

	test("discounts follow the categories and tags the unit gives the product", async () => {
		const shop = await store();
		const { id: companyId } = shop.company;
		const tags = await Promise.all(
			["Promo", "Outra"].map(name => prisma.tag.create({ data: { color: "#ff0000", companyId, name } })),
		);
		const [promo, other] = tags as [(typeof tags)[0], (typeof tags)[0]];
		await prisma.discount.create({
			data: { companyId, kind: "real", name: "Etiqueta", tagIds: [promo.id], type: "percent", value: 20 },
		});
		// A discount of another company must not reach this one, whatever it points to.
		await prisma.discount.create({
			data: {
				companyId: (await create.company()).id,
				kind: "real",
				name: "Alheio",
				productIds: [shop.product.id],
				type: "percent",
				value: 90,
			},
		});
		await prisma.productTag.create({ data: { productId: shop.product.id, tagId: promo.id } });
		expect(await shop.order()).toMatchObject({ subtotal: 800 });
		await prisma.unitProduct.update({
			data: { tags: { create: { tagId: other.id } }, tagsOverridden: true },
			where: { id: shop.unitProductId },
		});
		expect(await shop.order()).toMatchObject({ subtotal: 1000 });
	});
});

test("a product paused by the unit is not sold, even from an open cart", async () => {
	const shop = await store();
	await prisma.unitProduct.update({ data: { available: false }, where: { id: shop.unitProductId } });
	expect(await refusal(shop, {})).toBe("INVALID_ITEM");
	await prisma.unitProduct.update({ data: { available: true }, where: { id: shop.unitProductId } });
	expect(await shop.order()).toMatchObject({ total: 1000 });
});

describe("creating an order: options", () => {
	async function group(
		shop: Store,
		deltas: number[],
		data: { allowRepeatSelection?: boolean; maxSelect?: number; priceRule?: string; required?: boolean } = {},
	) {
		const created = await prisma.optionGroup.create({
			data: {
				name: "Adicionais",
				options: {
					create: deltas.map((priceDeltaCents, index) => ({ name: `Opção ${index}`, priceDeltaCents })),
				},
				productId: shop.product.id,
				...data,
			},
			include: { options: { orderBy: { name: "asc" } } },
		});
		return { ...created, ids: created.options.map(option => option.id) };
	}
	const choosing = (shop: Store, options: Record<string, number>, quantity = 1) => ({
		items: [
			{
				options: Object.entries(options).map(([optionId, each]) => ({ optionId, quantity: each })),
				quantity,
				unitProductId: shop.unitProductId,
			},
		],
	});

	test("a group charges the sum, the highest or the average of the chosen options", async () => {
		for (const [priceRule, expected] of [
			["sum", 1600],
			["highest", 1300],
			["average", 1200],
		] as const) {
			const shop = await store();
			const { ids } = await group(shop, [100, 200, 300], { priceRule });
			expect(await shop.order()).toMatchObject({ subtotal: 1000 });
			const order = await shop.order(choosing(shop, { [ids[0]!]: 1, [ids[1]!]: 1, [ids[2]!]: 1 }, 2));
			expect(order).toMatchObject({ items: [{ unitPrice: expected }], subtotal: expected * 2 });
		}
	});

	test("the order keeps the name, price and quantity of each option", async () => {
		const shop = await store();
		const { ids } = await group(shop, [150], { allowRepeatSelection: true });
		const order = await shop.order(choosing(shop, { [ids[0]!]: 3 }));
		expect(order.items[0]!.options).toMatchObject([
			{ groupName: "Adicionais", optionId: ids[0], optionName: "Opção 0", priceDeltaCents: 150, quantity: 3 },
		]);
		expect(order.subtotal).toBe(1450);
	});

	test("required groups, the maximum and repetition are enforced at their limits", async () => {
		const shop = await store();
		const { ids } = await group(shop, [0, 0, 0], { maxSelect: 2, required: true });
		const [a, b, c] = ids as [string, string, string];
		expect(await refusal(shop, {})).toBe("INVALID_OPTIONS");
		expect(await refusal(shop, choosing(shop, { [a]: 1, [b]: 1, [c]: 1 }))).toBe("INVALID_OPTIONS");
		expect(await refusal(shop, choosing(shop, { [a]: 2 }))).toBe("INVALID_OPTIONS");
		expect(await shop.order(choosing(shop, { [a]: 1, [b]: 1 }))).toMatchObject({ subtotal: 1000 });
	});

	test("an option listed twice, or from elsewhere, is refused", async () => {
		const shop = await store();
		expect(await refusal(shop, choosing(shop, { inexistente: 1 }))).toBe("INVALID_OPTIONS");
		const { ids } = await group(shop, [0]);
		const other = await store();
		const foreign = await group(other, [0]);
		expect(await refusal(shop, choosing(shop, { [foreign.ids[0]!]: 1 }))).toBe("INVALID_OPTIONS");
		const twice = { optionId: ids[0]!, quantity: 1 };
		expect(
			await refusal(shop, {
				items: [{ options: [twice, twice], quantity: 1, unitProductId: shop.unitProductId }],
			}),
		).toBe("INVALID_OPTIONS");
	});

	test("the unit renames, reprices, pauses and hides shared options", async () => {
		const shop = await store();
		const { ids } = await group(shop, [100, 100, 100]);
		const [renamed, paused, hidden] = ids as [string, string, string];
		const { unitProductId } = shop;
		await prisma.unitProductOptionOverride.createMany({
			data: [
				{ name: "Da casa", optionId: renamed, priceDeltaCents: 50, unitProductId },
				{ available: false, optionId: paused, unitProductId },
			],
		});
		await prisma.unitProductExcludedOption.create({ data: { optionId: hidden, unitProductId } });
		expect(await refusal(shop, choosing(shop, { [paused]: 1 }))).toBe("INVALID_OPTIONS");
		expect(await refusal(shop, choosing(shop, { [hidden]: 1 }))).toBe("INVALID_OPTIONS");
		const order = await shop.order(choosing(shop, { [renamed]: 1 }));
		expect(order).toMatchObject({
			items: [{ options: [{ optionName: "Da casa", priceDeltaCents: 50 }] }],
			subtotal: 1050,
		});
	});
	test("an option exclusive to the unit is sold, uses its recipe and is recognized in a repeated cart", async () => {
		const shop = await store();
		const { id: groupId } = await group(shop, [100]);
		const own = await prisma.unitProductAdditionalOption.create({
			data: { groupId, name: "Exclusiva", priceDeltaCents: 30, unitProductId: shop.unitProductId },
		});
		const request = choosing(shop, { [own.id]: 1 });
		const order = await shop.order(request);
		expect(order).toMatchObject({
			items: [
				{
					options: [
						{ groupName: "Adicionais", optionId: null, optionName: "Exclusiva", priceDeltaCents: 30 },
					],
				},
			],
			subtotal: 1030,
		});
		expect((await shop.order(request)).id).toBe(order.id);
	});
});

describe("creating an order: unit rules", () => {
	test("the unit's minimum order applies to delivery, not pickup", async () => {
		const shop = await store({ minOrderCents: 1500 });
		const { id: addressId } = await create.address(shop.customer);
		expect(await refusal(shop, { addressId, deliveryMethod: "delivery" })).toBe("BELOW_MIN_ORDER");
		expect((await shop.order({ deliveryMethod: "pickup" })).status).toBe("awaiting_payment");
	});

	test("the unit's delivery methods are enforced", async () => {
		const shop = await store({ deliveryMethods: ["pickup"] });
		const { id: addressId } = await create.address(shop.customer);
		expect(await refusal(shop, { addressId, deliveryMethod: "delivery" })).toBe(
			"DELIVERY_METHOD_UNAVAILABLE",
		);
		expect((await shop.order({ deliveryMethod: "pickup" })).status).toBe("awaiting_payment");
	});
});

describe("creating an order: coupons and credits", () => {
	const loyalty = [{ loyaltyEnabled: true }, { loyaltyEnabled: true }] as const;
	const coupon = (
		{ company }: Pick<Store, "company">,
		data: { maxUses?: number; type?: string; value: number },
	) => prisma.coupon.create({ data: { code: "PROMO", companyId: company.id, type: "fixed", ...data } });

	test("a coupon discounts the items and counts one use, only in its company", async () => {
		const shop = await store();
		const other = await store();
		const { id } = await coupon(shop, { type: "percent", value: 10 });
		expect(await refusal(other, { couponCode: "PROMO" })).toBe("COUPON_NOT_FOUND");
		expect(await shop.order({ couponCode: "promo" })).toMatchObject({
			couponId: id,
			discountCents: 100,
			total: 900,
		});
		expect(await prisma.coupon.findUniqueOrThrow({ where: { id } })).toMatchObject({ usedCount: 1 });
	});

	test("cashback and points leave the balance, up to exactly what the customer has", async () => {
		const shop = await store(...loyalty);
		await credits(shop, { cashback: 300, points: 200 });
		expect(await refusal(shop, { redeemCashbackCents: 301 })).toBe("INSUFFICIENT_BALANCE");
		expect(await refusal(shop, { redeemLoyaltyPoints: 201 })).toBe("INSUFFICIENT_BALANCE");
		const order = await shop.order({ redeemCashbackCents: 300, redeemLoyaltyPoints: 200 });
		expect(order).toMatchObject({ cashbackCentsRedeemed: 300, loyaltyPointsRedeemed: 200, total: 500 });
		const where = { orderId: order.id };
		expect(await prisma.cashbackLedger.findMany({ where })).toMatchObject([
			{ amount: -300, type: "redemption" },
		]);
		expect(await prisma.loyaltyLedger.findMany({ where })).toMatchObject([
			{ amount: -200, type: "redemption" },
		]);
		expect(await refusal(shop, { redeemCashbackCents: 1 })).toBe("INSUFFICIENT_BALANCE");
	});

	test("credits of another company cannot be spent here", async () => {
		const shop = await store(...loyalty);
		const other = await store(...loyalty);
		const customer = await create.customer(other.company, { userId: shop.customer.userId });
		await credits({ ...other, customer }, { cashback: 500 });
		expect(await refusal(shop, { redeemCashbackCents: 1 })).toBe("INSUFFICIENT_BALANCE");
	});

	test("credits never exceed the items left after the coupon, and never pay the delivery", async () => {
		const shop = await store({ deliveryFee: 500, loyaltyEnabled: true }, { loyaltyEnabled: true });
		await credits(shop, { cashback: 900, points: 900 });
		await coupon(shop, { value: 300 });
		const { id: addressId } = await create.address(shop.customer);
		expect(
			await shop.order({
				addressId,
				couponCode: "PROMO",
				deliveryMethod: "delivery",
				redeemCashbackCents: 600,
				redeemLoyaltyPoints: 600,
			}),
		).toMatchObject({
			cashbackCentsRedeemed: 600,
			discountCents: 300,
			loyaltyPointsRedeemed: 100,
			total: 500,
		});
	});

	test("credits are ignored while the company or the unit keeps the program off", async () => {
		for (const [unit, company] of [
			[{ loyaltyEnabled: true }, {}],
			[{}, { loyaltyEnabled: true }],
		] as const) {
			const shop = await store(unit, company);
			await credits(shop, { cashback: 500, points: 500 });
			expect(await shop.order({ redeemCashbackCents: 500, redeemLoyaltyPoints: 500 })).toMatchObject({
				cashbackCentsRedeemed: 0,
				loyaltyPointsRedeemed: 0,
				total: 1000,
			});
		}
	});

	test("an order fully paid with credits is received at once, with its delivery window", async () => {
		const shop = await store(...loyalty);
		await credits(shop, { cashback: 1000 });
		const before = Date.now();
		const { id } = await shop.order({ redeemCashbackCents: 1000 });
		const order = await prisma.order.findUniqueOrThrow({ include: { statusEvents: true }, where: { id } });
		expect(order).toMatchObject({ status: "recebido", statusEvents: [{ status: "recebido" }], total: 0 });
		const minutes = (date: Date | null) => Math.round((date!.getTime() - before) / MINUTE);
		expect(
			[order.estimatedDeliveryFromAt, order.estimatedPrepEndAt, order.estimatedDeliveryToAt].map(minutes),
		).toEqual([10, 20, 20]);
	});

	test("without preparation times, a free order gets no delivery window; one bound serves as both", async () => {
		const free = async (data: { prepTimeMaxMinutes: null; prepTimeMinMinutes: null | number }) => {
			const shop = await store({ loyaltyEnabled: true, ...data }, { loyaltyEnabled: true });
			await credits(shop, { cashback: 1000 });
			const { id } = await shop.order({ redeemCashbackCents: 1000 });
			return prisma.order.findUniqueOrThrow({ where: { id } });
		};
		expect(await free({ prepTimeMaxMinutes: null, prepTimeMinMinutes: null })).toMatchObject({
			estimatedDeliveryToAt: null,
			estimatedMaxMinutes: null,
			estimatedMinMinutes: null,
		});
		const single = await free({ prepTimeMaxMinutes: null, prepTimeMinMinutes: 15 });
		expect(single).toMatchObject({ estimatedMaxMinutes: 15, estimatedMinMinutes: 15 });
		expect(single.estimatedPrepEndAt).toEqual(single.estimatedDeliveryToAt);
	});

	test("a coupon scoped to a product or category only accepts orders with it", async () => {
		const shop = await store();
		const other = await create.product(shop.company, { units: [shop.unit] });
		await prisma.coupon.create({
			data: {
				code: "PRODUTO",
				companyId: shop.company.id,
				productIds: [other.id],
				type: "fixed",
				value: 100,
			},
		});
		expect(await refusal(shop, { couponCode: "PRODUTO" })).toBe("COUPON_OUT_OF_SCOPE");
		expect(
			await shop.order({
				couponCode: "PRODUTO",
				items: [{ quantity: 1, unitProductId: other.unitProducts[0]!.id }],
			}),
		).toMatchObject({ couponId: expect.any(String), discountCents: 100 });

		const category = await prisma.category.create({
			data: { companyId: shop.company.id, name: "Doces" },
		});
		await prisma.productCategory.create({
			data: { categoryId: category.id, productId: shop.product.id },
		});
		await prisma.coupon.create({
			data: {
				categoryIds: [category.id],
				code: "CATEGORIA",
				companyId: shop.company.id,
				type: "fixed",
				value: 100,
			},
		});
		const another = await create.product(shop.company, { units: [shop.unit] });
		expect(
			await refusal(shop, {
				couponCode: "CATEGORIA",
				items: [{ quantity: 2, unitProductId: another.unitProducts[0]!.id }],
			}),
		).toBe("COUPON_OUT_OF_SCOPE");
		expect(await shop.order({ couponCode: "CATEGORIA" })).toMatchObject({ discountCents: 100 });
	});

	test("a coupon limited per customer can be used once by each customer", async () => {
		const shop = await store();
		await prisma.coupon.create({
			data: {
				code: "PORCLIENTE",
				companyId: shop.company.id,
				maxUsesPerCustomer: 1,
				type: "fixed",
				value: 100,
			},
		});
		expect(await shop.order({ couponCode: "PORCLIENTE" })).toMatchObject({ discountCents: 100 });
		expect(
			await refusal(shop, {
				couponCode: "PORCLIENTE",
				items: [{ quantity: 2, unitProductId: shop.unitProductId }],
			}),
		).toBe("COUPON_EXHAUSTED");
		const otherCustomer = await create.customer(shop.company);
		expect(
			await new CreateOrder(prisma).execute(otherCustomer.userId, shop.body({ couponCode: "PORCLIENTE" })),
		).toMatchObject({ discountCents: 100 });
	});

	test("simultaneous orders by one customer respect the per-customer limit", async () => {
		const shop = await store();
		await prisma.coupon.create({
			data: {
				code: "CONCORRENTE",
				companyId: shop.company.id,
				maxUsesPerCustomer: 1,
				type: "fixed",
				value: 100,
			},
		});
		const results = await Promise.allSettled(
			[1, 2, 3].map(quantity =>
				shop.order({
					couponCode: "CONCORRENTE",
					items: [{ quantity, unitProductId: shop.unitProductId }],
				}),
			),
		);
		expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
		for (const result of results)
			if (result.status === "rejected") expect(result.reason).toMatchObject({ message: "COUPON_EXHAUSTED" });
		expect(
			await prisma.coupon.findFirstOrThrow({
				where: { code: "CONCORRENTE", companyId: shop.company.id },
			}),
		).toMatchObject({ usedCount: 1 });
	});

	test("the discount is spread over the lines without losing a cent", async () => {
		const shop = await store();
		await coupon(shop, { value: 100 });
		const line = { quantity: 1, unitProductId: shop.unitProductId };
		const { id } = await shop.order({ couponCode: "PROMO", items: [line, line, line] });
		const items = await prisma.orderItem.findMany({ where: { orderId: id } });
		expect(items.map(item => item.netRevenueCents).sort()).toEqual([966, 967, 967]);
	});
});

test("simultaneous orders spend a balance, and the last use of a coupon, only once", async () => {
	const shop = await store({ loyaltyEnabled: true }, { loyaltyEnabled: true });
	await credits(shop, { cashback: 300, points: 300 });
	await prisma.coupon.create({
		data: { code: "UNICO", companyId: shop.company.id, maxUses: 1, type: "fixed", value: 100 },
	});
	// Distinct carts: identical ones would reuse the same order.
	const twice = (data: Partial<CreateOrderBody>) =>
		Promise.allSettled(
			[1, 2, 3].map(quantity =>
				shop.order({ ...data, items: [{ quantity, unitProductId: shop.unitProductId }] }),
			),
		);
	for (const [data, error] of [
		[{ redeemCashbackCents: 300 }, "INSUFFICIENT_BALANCE"],
		[{ redeemLoyaltyPoints: 300 }, "INSUFFICIENT_BALANCE"],
		[{ couponCode: "UNICO" }, "COUPON_EXHAUSTED"],
	] as const) {
		const results = await twice(data);
		expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
		for (const result of results)
			if (result.status === "rejected") expect(result.reason).toMatchObject({ message: error });
	}
	const customerId = shop.customer.id;
	const sum = { _sum: { amount: true }, where: { customerId } } as const;
	expect((await prisma.cashbackLedger.aggregate(sum))._sum.amount).toBe(0);
	expect((await prisma.loyaltyLedger.aggregate(sum))._sum.amount).toBe(0);
	expect(await prisma.coupon.findFirstOrThrow({ where: { companyId: shop.company.id } })).toMatchObject({
		usedCount: 1,
	});
});

describe("creating an order: price, stock and origin", () => {
	/** Global to every company: whoever creates one turns it off again. */
	const platformFee = (
		name: string,
		applicationScope: string,
		fixedValue: number,
		displayMode = "checkout_only",
	) =>
		prisma.platformFee.create({
			data: { applicationScope, displayMode, fixedValue, name, nameKey: crypto.randomUUID() },
		});

	test("embedded fees show inside the item price, also when the order is read again", async () => {
		const shop = await store();
		const fee = await platformFee("Serviço", "product", 50, "embedded");
		try {
			buyerFee = 100;
			const body = shop.body({ items: [{ quantity: 2, unitProductId: shop.unitProductId }] });
			const execute = () => new CreateOrder(prisma).execute(shop.customer.userId, body);
			const order = await execute();
			expect(order).toMatchObject({
				buyerFeeTotalCents: 100,
				fees: [{ amountCents: 100, displayMode: "embedded", name: "Serviço", platformFeeId: fee.id }],
				items: [{ displayTotal: 2100, displayUnitPrice: 1050, total: 2000, unitPrice: 1000 }],
				total: 2100,
			});
			expect(await execute()).toEqual(order);
		} finally {
			await prisma.platformFee.update({ data: { active: false }, where: { id: fee.id } });
		}
	});

	test("fees SimIntPay charges as one keep the names of the fees behind it", async () => {
		const shop = await store();
		const fees = [await platformFee("Operação", "order", 30), await platformFee("Suporte", "order", 45)];
		await prisma.companySimpayIntegration.create({
			data: { buyerFeeRevision: "rev", companyId: shop.company.id, registrationId: "registration" },
		});
		const none = { fixedValue: 0, percentageValue: 0 };
		const totals = { order: { fixedValue: 75, percentageValue: 0 }, product: none };
		setFeeModeSource({
			companyFees: async () => ({
				...plainFees,
				additiveFees: { effective: totals, revision: "rev" },
			}),
		});
		try {
			buyerFee = 75;
			expect(await shop.order()).toMatchObject({
				fees: [{ amountCents: 75, name: "Operação + Suporte", platformFeeId: null }],
				total: 1075,
			});
		} finally {
			setFeeModeSource({ companyFees: async () => plainFees });
			await prisma.platformFee.updateMany({
				data: { active: false },
				where: { id: { in: fees.map(({ id }) => id) } },
			});
		}
	});

	test("without a quote there is no order; an unexpected failure is not disguised", async () => {
		const shop = await store();
		const failing = (error: Error) =>
			setChargeQuoteSource({
				quotePayment: async () => {
					throw error;
				},
			});
		try {
			failing(new PaymentProviderError("Simpay", "offline", 503));
			expect(await refusal(shop, {})).toBe("PRICING_UNAVAILABLE");
			failing(new TypeError("bug"));
			expect(await refusal(shop, {})).toBe("bug");
		} finally {
			setChargeQuoteSource(quoting);
		}
	});

	test("the recipe is reserved and its cost recorded; missing ingredients refuse the order", async () => {
		const shop = await store();
		const stock = await ingredient(shop, { cost: 2, perUnit: 100, quantity: 250 });
		const two = { items: [{ quantity: 2, unitProductId: shop.unitProductId }] };
		const { id } = await shop.order(two);
		expect(await stock()).toEqual({ quantity: 250, reserved: 200 });
		expect(await prisma.orderItem.findFirstOrThrow({ where: { orderId: id } })).toMatchObject({
			costCents: 400,
			costCentsAtSale: 400,
			netRevenueCents: 2000,
		});
		expect(await refusal(shop, {})).toBe("INSUFFICIENT_STOCK");
		expect(await stock()).toEqual({ quantity: 250, reserved: 200 });
	});

	test("two customers dispute the last item and only one takes it", async () => {
		const shop = await store();
		await prisma.unitProduct.update({ data: { stock: 1 }, where: { id: shop.unitProductId } });
		const rival = await create.customer(shop.company);
		const results = await Promise.allSettled([
			shop.order(),
			new CreateOrder(prisma).execute(rival.userId, shop.body()),
		]);
		expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
		expect(results.find(result => result.status === "rejected")).toMatchObject({
			reason: { message: "INSUFFICIENT_STOCK" },
		});
		expect(await prisma.unitProduct.findUniqueOrThrow({ where: { id: shop.unitProductId } })).toMatchObject({
			stock: 0,
		});
		expect(await orderCount(shop)).toBe(1);
	});

	test("the campaign is recorded, and the marketing address loses its query", async () => {
		const shop = await store();
		const attribution = { consent: true as const, consentVersion: "1" };
		const { id } = await new CreateOrder(prisma).execute(
			shop.customer.userId,
			shop.body({
				marketingAttribution: { ...attribution, sourceUrl: "https://loja.test/menu?email=a@b.test#x" },
				origin: { first: { source: "Instagram" } },
			}),
			{ ip: "1".repeat(80), userAgent: "u".repeat(2000) },
		);
		const order = await prisma.order.findUniqueOrThrow({ where: { id } });
		expect(order).toMatchObject({ firstUtmSource: "instagram", lastUtmSource: "instagram" });
		expect(order.marketingAttribution).toMatchObject({
			consentedAt: expect.any(String),
			ip: "1".repeat(64),
			sourceUrl: "https://loja.test/menu",
			userAgent: "u".repeat(1024),
		});
		const bare = await store();
		const second = await bare.order({ marketingAttribution: attribution });
		const saved = await prisma.order.findUniqueOrThrow({ where: { id: second.id } });
		expect(Object.keys(saved.marketingAttribution as object).sort()).toEqual([
			"consent",
			"consentVersion",
			"consentedAt",
		]);
	});
});

describe("creating an order: repeated requests", () => {
	test("the same key sent in parallel creates one order and one reservation", async () => {
		const shop = await store();
		await prisma.unitProduct.update({ data: { stock: 5 }, where: { id: shop.unitProductId } });
		const body = shop.body();
		const orders = await Promise.all(
			Array.from({ length: 3 }, () => new CreateOrder(prisma).execute(shop.customer.userId, body)),
		);
		expect(new Set(orders.map(({ id }) => id)).size).toBe(1);
		expect(await prisma.unitProduct.findUniqueOrThrow({ where: { id: shop.unitProductId } })).toMatchObject({
			stock: 4,
		});
	});

	test("a uniqueness failure that is not the key is not mistaken for a repetition", async () => {
		const shop = await store();
		const failure = Object.assign(new Error("another unique column"), { code: "P2002" });
		const broken = new Proxy(prisma, {
			get: (target, key) =>
				key === "$transaction" ? () => Promise.reject(failure) : Reflect.get(target, key),
		});
		await expect(new CreateOrder(broken).execute(shop.customer.userId, shop.body())).rejects.toBe(failure);
	});

	test("an identical unpaid order is reused; any difference creates another", async () => {
		const shop = await store({ loyaltyEnabled: true }, { loyaltyEnabled: true });
		await credits(shop, { cashback: 100, points: 100 });
		await prisma.coupon.create({
			data: { code: "PROMO", companyId: shop.company.id, type: "fixed", value: 50 },
		});
		const { options } = await prisma.optionGroup.create({
			data: {
				name: "Extra",
				options: { create: [{ name: "Queijo" }, { name: "Mel" }] },
				productId: shop.product.id,
			},
			include: { options: true },
		});
		const [cheese, honey] = options.map(({ id }) => ({ optionId: id, quantity: 1 }));
		const item = {
			note: "sem sal",
			options: [cheese!, honey!],
			quantity: 1,
			unitProductId: shop.unitProductId,
		};
		const request = {
			couponCode: "PROMO",
			items: [item, { quantity: 2, unitProductId: shop.unitProductId }],
			redeemCashbackCents: 100,
			redeemLoyaltyPoints: 100,
		};
		const first = await shop.order(request);
		// Same cart in another order, although the credits were already taken by the first one.
		expect(
			(
				await shop.order({
					...request,
					couponCode: " promo ",
					items: [request.items[1]!, { ...item, options: [honey!, cheese!] }],
				})
			).id,
		).toBe(first.id);
		expect(await prisma.coupon.findFirstOrThrow({ where: { companyId: shop.company.id } })).toMatchObject({
			usedCount: 1,
		});
		const plain = { couponCode: "PROMO", items: request.items };
		const second = await shop.order(plain);
		expect(second.id).not.toBe(first.id);
		const different = [
			{ items: request.items },
			{ ...plain, items: [{ ...item, note: "com sal" }, request.items[1]!] },
			{ ...plain, items: [{ ...item, options: [cheese!] }, request.items[1]!] },
			{
				...plain,
				items: [
					item,
					{ quantity: 1, unitProductId: shop.unitProductId },
					{ quantity: 1, unitProductId: shop.unitProductId },
				],
			},
		];
		const ids = new Set([first.id, second.id]);
		for (const data of different) ids.add((await shop.order(data)).id);
		expect(ids.size).toBe(2 + different.length);
	});

	test("a paid order, or one older than 30 minutes, is never reused", async () => {
		const shop = await store();
		const first = await shop.order();
		await create.payment(first, { status: "failed" });
		expect((await shop.order()).id).toBe(first.id);
		await prisma.payment.update({ data: { status: "confirmed" }, where: { orderId: first.id } });
		const second = await shop.order();
		expect(second.id).not.toBe(first.id);
		await prisma.order.update({ data: { createdAt: ago(31 * MINUTE) }, where: { id: second.id } });
		expect((await shop.order()).id).not.toBe(second.id);
	});
});

describe("changing the status of an order", () => {
	const outbox: WhatsAppSender = { deliveryMode: "outbox", sendMessage: async () => {} };
	/** Records what reaches the customer; SimIntPay accepts or refuses refunds. */
	function panel({ refuseRefund = false } = {}) {
		const emails: { message: string; reviewUrl?: string; status: string; to: string }[] = [];
		const refunded: { amountCents: number }[] = [];
		const simpay = {
			refundPayment: async (_merchant: unknown, _payment: string, data: { amountCents: number }) => {
				if (refuseRefund) throw new PaymentProviderError("Simpay", "recusado", 422);
				refunded.push(data);
				return { externalId: "refund_1" };
			},
		} as unknown as SimpayClient;
		const over = (client: typeof prisma) =>
			new UpdateOrderStatus(client, outbox, new RefundPayment(prisma, simpay), {
				send: async email => void emails.push(email),
			});
		const updates = over(prisma);
		return { emails, over, refunded, update: updates.execute.bind(updates) };
	}
	const saved = (id: string) =>
		prisma.order.findUniqueOrThrow({ include: { items: true, statusEvents: true }, where: { id } });

	test("another company cannot change the order; the platform can", async () => {
		const shop = await store();
		const other = await store();
		const { id } = await create.order(shop, { status: "recebido" });
		const { update } = panel();
		await expect(update(other.company.id, id, { status: "pronto" })).rejects.toThrow("ORDER_NOT_FOUND");
		expect(await saved(id)).toMatchObject({ status: "recebido", statusEvents: [] });
		await update(null, id, { status: "pronto" });
		expect(await saved(id)).toMatchObject({ status: "pronto", statusEvents: [{ status: "pronto" }] });
	});

	test("only a cook of the same company can be assigned, and never by the courier", async () => {
		const shop = await store();
		const other = await create.company();
		const { id } = await create.order(shop, { deliveryMethod: "delivery", status: "recebido" });
		const { id: courierId } = await create.staff(shop.company, "courier");
		await prisma.delivery.create({
			data: { companyId: shop.company.id, courierId, orderId: id, unitId: shop.unit.id },
		});
		const { update } = panel();
		const assign = (preparedById: string, role?: "courier") =>
			update(shop.company.id, id, { preparedById, status: "em_preparo" }, role, courierId);
		const cook = await create.staff(shop.company, "kitchen");
		for (const { id: stranger } of [
			await create.staff(other, "kitchen"),
			await create.staff(shop.company, "manager"),
		])
			await expect(assign(stranger)).rejects.toThrow("FORBIDDEN");
		await expect(assign(cook.id, "courier")).rejects.toThrow("FORBIDDEN");
		expect(await saved(id)).toMatchObject({ preparedById: null, status: "recebido" });
		await assign(cook.id);
		expect(await saved(id)).toMatchObject({ preparedById: cook.id, status: "em_preparo" });
		await update(shop.company.id, id, { preparedById: null, status: "em_preparo" });
		expect(await saved(id)).toMatchObject({ preparedById: null });
	});

	test("a problem needs a reason, which stays on the order", async () => {
		const shop = await store();
		const { id } = await create.order(shop, { deliveryMethod: "delivery", status: "saiu_para_entrega" });
		const { update } = panel();
		await expect(update(shop.company.id, id, { status: "problema" })).rejects.toThrow("INVALID_TRANSITION");
		await update(shop.company.id, id, { problemReason: "Endereço errado", status: "problema" });
		await update(shop.company.id, id, { status: "saiu_para_entrega" });
		expect(await saved(id)).toMatchObject({ problemReason: "Endereço errado", status: "saiu_para_entrega" });
	});

	test("cancelling before preparation frees stock and cost; reopening takes them again", async () => {
		const shop = await store();
		const stock = await ingredient(shop, { cost: 3, perUnit: 10, quantity: 10 });
		const { id } = await shop.order();
		const { update } = panel();
		await update(shop.company.id, id, { cancelReason: "Cliente desistiu", status: "cancelado" });
		expect(await stock()).toEqual({ quantity: 10, reserved: 0 });
		expect(await saved(id)).toMatchObject({
			cancelReason: "Cliente desistiu",
			items: [{ costCents: 0, costCentsAtSale: 30 }],
		});
		await update(shop.company.id, id, { status: "recebido" });
		expect(await stock()).toEqual({ quantity: 10, reserved: 10 });
		expect(await saved(id)).toMatchObject({
			cancelReason: null,
			items: [{ costCents: 30 }],
			status: "recebido",
		});
	});

	test("an order without recorded cost keeps a cost of zero or the restored one", async () => {
		const shop = await store();
		await ingredient(shop, { cost: 3, perUnit: 10, quantity: 10 });
		const { id } = await shop.order();
		const { update } = panel();
		await prisma.orderItem.updateMany({ data: { costCents: null }, where: { orderId: id } });
		await update(shop.company.id, id, { status: "cancelado" });
		expect(await saved(id)).toMatchObject({ cancelReason: null, items: [{ costCents: 0 }] });
		await prisma.orderItem.updateMany({ data: { costCents: null }, where: { orderId: id } });
		await update(shop.company.id, id, { status: "recebido" });
		expect(await saved(id)).toMatchObject({ items: [{ costCents: 30 }] });
	});

	test("reopening is refused when the stock was already sold to someone else", async () => {
		const shop = await store();
		await ingredient(shop, { perUnit: 10, quantity: 10 });
		const { id } = await shop.order();
		const { update } = panel();
		await update(shop.company.id, id, { status: "cancelado" });
		await shop.order({ items: [{ note: "outro", quantity: 1, unitProductId: shop.unitProductId }] });
		await expect(update(shop.company.id, id, { status: "recebido" })).rejects.toThrow("INSUFFICIENT_STOCK");
		expect(await saved(id)).toMatchObject({ status: "cancelado" });
	});

	test("preparation consumes the ingredients once; cancelling later does not bring them back", async () => {
		const shop = await store();
		const stock = await ingredient(shop, { perUnit: 10, quantity: 30 });
		const { id } = await shop.order();
		const cook = await create.staff(shop.company, "kitchen");
		const { update } = panel();
		await update(shop.company.id, id, { preparedById: cook.id, status: "em_preparo" });
		await update(shop.company.id, id, { status: "pronto" });
		await update(shop.company.id, id, { status: "em_preparo" });
		await update(shop.company.id, id, { status: "cancelado" });
		expect(await stock()).toEqual({ quantity: 20, reserved: 0 });
		const movements = await prisma.inventoryMovement.findMany({ where: { orderId: id } });
		expect(movements).toMatchObject([{ type: "consumption", userId: cook.id }]);
	});

	test("after preparation, cancelling returns no stock unless asked for stock-controlled products", async () => {
		for (const restoreStock of [false, true]) {
			const shop = await store();
			await prisma.unitProduct.update({ data: { stock: 5 }, where: { id: shop.unitProductId } });
			const { id } = await shop.order({ items: [{ quantity: 2, unitProductId: shop.unitProductId }] });
			const { update } = panel();
			await update(shop.company.id, id, { status: "em_preparo" });
			await update(shop.company.id, id, { restoreStock, status: "cancelado" });
			expect((await prisma.unitProduct.findUniqueOrThrow({ where: { id: shop.unitProductId } })).stock).toBe(
				restoreStock ? 5 : 3,
			);
		}
	});

	test("reaching a concluded status accrues cashback and points from the commercial total, once", async () => {
		const shop = await store(
			{ cashbackPercent: 7, loyaltyEnabled: true, loyaltyPointsRate: 3 },
			{ loyaltyEnabled: true },
		);
		const { id } = await create.order(shop, {
			items: [{ product: shop.product }],
			status: "pronto",
			subtotal: 999,
			total: 999,
		});
		const { update } = panel();
		await update(shop.company.id, id, { status: "entregue" });
		expect(await prisma.cashbackLedger.findMany({ where: { orderId: id, type: "accrual" } })).toMatchObject([
			{ amount: 69 },
		]);
		expect(await prisma.loyaltyLedger.findMany({ where: { orderId: id, type: "earn" } })).toMatchObject([
			{ amount: 29 },
		]);
		await update(shop.company.id, id, { status: "em_preparo" });
		await update(shop.company.id, id, { status: "entregue" });
		expect(await prisma.cashbackLedger.count({ where: { orderId: id, type: "accrual" } })).toBe(1);
		expect(await prisma.loyaltyLedger.count({ where: { orderId: id, type: "earn" } })).toBe(1);
	});

	test("cancelling or expiring returns redeemed credits and the coupon use, and reverses credited rewards", async () => {
		const shop = await store(
			{ cashbackPercent: 10, loyaltyEnabled: true, loyaltyPointsRate: 5 },
			{ loyaltyEnabled: true },
		);
		const coupon = await prisma.coupon.create({
			data: {
				code: `VOLTA${crypto.randomUUID().slice(0, 6)}`.toUpperCase(),
				companyId: shop.company.id,
				type: "fixed",
				value: 100,
			},
		});
		async function richOrder() {
			const { id: seed } = await create.order(shop, { status: "entregue" });
			await prisma.cashbackLedger.create({
				data: { amount: 1000, customerId: shop.customer.id, orderId: seed, type: "accrual" },
			});
			await prisma.loyaltyLedger.create({
				data: { amount: 1000, customerId: shop.customer.id, orderId: seed, type: "earn" },
			});
			return shop.order({
				couponCode: coupon.code,
				items: [{ quantity: 1, unitProductId: shop.unitProductId }],
				redeemCashbackCents: 300,
				redeemLoyaltyPoints: 200,
			});
		}
		const balances = async () => ({
			cashback: (
				await prisma.cashbackLedger.aggregate({
					_sum: { amount: true },
					where: { customerId: shop.customer.id },
				})
			)._sum.amount,
			couponUses: (await prisma.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).usedCount,
			points: (
				await prisma.loyaltyLedger.aggregate({
					_sum: { amount: true },
					where: { customerId: shop.customer.id },
				})
			)._sum.amount,
		});
		const { update } = panel();
		const cancelled = await richOrder();
		const afterOrder = await balances();
		await update(shop.company.id, cancelled.id, { status: "cancelado" });
		expect(await balances()).toEqual({
			cashback: (afterOrder.cashback ?? 0) + 300,
			couponUses: 0,
			points: (afterOrder.points ?? 0) + 200,
		});
		const expired = await richOrder();
		await expireUnpaid(shop, expired.id);
		expect(await prisma.order.findUniqueOrThrow({ where: { id: expired.id } })).toMatchObject({
			status: "falta_de_pagamento",
		});
		expect((await prisma.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).usedCount).toBe(0);
		expect(
			(await prisma.cashbackLedger.aggregate({ _sum: { amount: true }, where: { orderId: expired.id } }))._sum
				.amount,
		).toBe(0);
		expect(
			(await prisma.loyaltyLedger.aggregate({ _sum: { amount: true }, where: { orderId: expired.id } }))._sum
				.amount,
		).toBe(0);
	});

	test("a free order paid only with credits returns them and the coupon when cancelled", async () => {
		const shop = await store(
			{ cashbackPercent: 0, loyaltyEnabled: true, loyaltyPointsRate: 0 },
			{ loyaltyEnabled: true },
		);
		const coupon = await prisma.coupon.create({
			data: {
				code: `ZERO${crypto.randomUUID().slice(0, 6)}`.toUpperCase(),
				companyId: shop.company.id,
				type: "fixed",
				value: 600,
			},
		});
		const { id: seed } = await create.order(shop, { status: "entregue" });
		await prisma.cashbackLedger.create({
			data: { amount: 2000, customerId: shop.customer.id, orderId: seed, type: "accrual" },
		});
		await prisma.loyaltyLedger.create({
			data: { amount: 2000, customerId: shop.customer.id, orderId: seed, type: "earn" },
		});
		const order = await shop.order({
			couponCode: coupon.code,
			redeemCashbackCents: 200,
			redeemLoyaltyPoints: 200,
		});
		expect(order.total).toBe(0);
		expect(order.status).toBe("recebido");
		const { update } = panel();
		await update(shop.company.id, order.id, { status: "cancelado" });
		expect(await prisma.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).toMatchObject({
			usedCount: 0,
		});
		expect(
			(await prisma.cashbackLedger.aggregate({ _sum: { amount: true }, where: { orderId: order.id } }))._sum
				.amount,
		).toBe(0);
		expect(
			(await prisma.loyaltyLedger.aggregate({ _sum: { amount: true }, where: { orderId: order.id } }))._sum
				.amount,
		).toBe(0);
	});

	async function paid(shop: Store, data: Parameters<typeof create.payment>[1] = {}) {
		const order = await create.order(shop, { status: "recebido", subtotal: 1000 });
		await create.payment(order, { simpayPaymentId: "pay_1", status: "confirmed", ...data });
		return order.id;
	}

	test("cancelling a paid order returns the money before the status changes", async () => {
		const shop = await store();
		const id = await paid(shop);
		const accepting = panel();
		await accepting.update(shop.company.id, id, { cancelReason: "Sem insumo", status: "cancelado" });
		expect(accepting.refunded).toMatchObject([{ amountCents: 1000 }]);
		expect(await saved(id)).toMatchObject({ refundedCents: 1000, status: "cancelado" });
		await expect(accepting.update(shop.company.id, id, { status: "recebido" })).rejects.toThrow(
			"ORDER_REFUNDED",
		);
		// Editing the reason of the cancelled order neither fails nor refunds again.
		await accepting.update(shop.company.id, id, { cancelReason: "Outro motivo", status: "cancelado" });
		expect(accepting.refunded).toHaveLength(1);
		expect(await saved(id)).toMatchObject({
			cancelReason: "Outro motivo",
			statusEvents: [{ status: "cancelado" }],
		});
	});

	test("a refused refund still cancels the order and leaves the refund pending for retry or manual record", async () => {
		const shop = await store();
		const id = await paid(shop);
		const refusing = panel({ refuseRefund: true });
		const result = await refusing.update(shop.company.id, id, {
			cancelReason: "Sem insumo",
			status: "cancelado",
		});
		expect(result).toMatchObject({ refundPending: true, status: "cancelado" });
		expect(await saved(id)).toMatchObject({ refundedCents: 0, status: "cancelado" });
		expect(await prisma.refund.findFirstOrThrow({ where: { orderId: id } })).toMatchObject({
			method: "gateway",
			status: "failed",
		});

		const retry = await new RefundPayment(prisma, {
			refundPayment: async (_merchant: unknown, _payment: string, data: { amountCents: number }) => {
				expect(data.amountCents).toBe(1000);
				return { externalId: "refund_2" };
			},
		} as unknown as SimpayClient).execute(shop.company.id, id, { method: "manual" });
		expect(retry).toMatchObject({ amount: 1000, method: "manual", status: "completed" });
		expect(await saved(id)).toMatchObject({ refundedCents: 1000, status: "cancelado" });
	});

	test("a partial refund allows reopening, and the next cancellation returns only the rest", async () => {
		const shop = await store();
		const id = await paid(shop);
		const { refunded, update } = panel();
		await update(shop.company.id, id, { refund: { amount: 400, method: "manual" }, status: "cancelado" });
		expect(refunded).toEqual([]);
		await update(shop.company.id, id, { status: "recebido" });
		await update(shop.company.id, id, { status: "cancelado" });
		expect(refunded).toMatchObject([{ amountCents: 600 }]);
		expect(await saved(id)).toMatchObject({ refundedCents: 1000 });
	});

	test("nothing is refunded automatically when the money did not come through SimIntPay", async () => {
		const shop = await store();
		const { refunded, update } = panel();
		for (const data of [{ simpayPaymentId: null }, { status: "pending" }]) {
			const id = await paid(shop, data);
			await update(shop.company.id, id, { status: "cancelado" });
			expect(await saved(id)).toMatchObject({ refundedCents: 0, status: "cancelado" });
		}
		expect(refunded).toEqual([]);
	});

	test("only a real delay in the kitchen moves the promised window", async () => {
		const shop = await store();
		const at = (minutes: number) => new Date(Date.now() + minutes * MINUTE);
		const { id } = await create.order(shop, {
			estimatedDeliveryFromAt: at(20),
			estimatedDeliveryToAt: at(40),
			estimatedPrepEndAt: at(20),
			status: "recebido",
		});
		const { update } = panel();
		const promise = async () => {
			const order = await saved(id);
			return [
				order.estimatedDeliveryFromAt,
				order.estimatedPrepEndAt,
				order.estimatedDeliveryToAt,
				order.estimatedStatusCompletionAt,
			].map(date => date && Math.round((date.getTime() - Date.now()) / MINUTE));
		};
		await update(shop.company.id, id, { estimatedMinutes: 10, status: "em_preparo" });
		expect(await promise()).toEqual([20, 20, 40, 10]);
		await update(shop.company.id, id, { estimatedMinutes: 35, status: "em_preparo" });
		expect(await promise()).toEqual([35, 35, 55, 35]);
		await update(shop.company.id, id, { status: "pronto" });
		expect(await promise()).toEqual([35, 35, 55, null]);
	});

	test("the message leaves by the session of the unit, then of the company, and none without either", async () => {
		const shop = await store();
		const { update } = panel();
		const sessions = async () => {
			const { id } = await create.order(shop, { status: "recebido" });
			await update(shop.company.id, id, { status: "pronto" });
			return (await prisma.whatsAppNotification.findMany({ where: { orderId: id } })).map(
				({ sessionName }) => sessionName,
			);
		};
		expect(await sessions()).toEqual([]);
		const names = { company: `empresa-${shop.company.id}`, unit: `unidade-${shop.unit.id}` };
		await prisma.companyWhatsAppConnection.create({
			data: { companyId: shop.company.id, connectedPhone: "+5581911111111", sessionName: names.company },
		});
		await prisma.unitWhatsAppConnection.create({
			data: { companyId: shop.company.id, sessionName: names.unit, unitId: shop.unit.id },
		});
		expect(await sessions()).toEqual([names.company]);
		await prisma.unitWhatsAppConnection.update({
			data: { connectedPhone: "+5581922222222" },
			where: { unitId: shop.unit.id },
		});
		expect(await sessions()).toEqual([names.unit]);
	});

	test("completing invites to review; going back notifies nobody", async () => {
		const shop = await store();
		const { id } = await create.order(shop, { status: "pronto" });
		const { emails, update } = panel();
		await update(shop.company.id, id, { status: "retirado" });
		expect(emails).toMatchObject([{ status: "retirado", to: shop.customer.user.email }]);
		expect(new URL(emails[0]!.reviewUrl!)).toMatchObject({
			pathname: `/${shop.unit.slug}/rate`,
			search: `?orderId=${id}`,
		});
		await update(shop.company.id, id, { status: "pronto" });
		expect(emails).toHaveLength(1);
	});

	test("cancelling an order that expired unpaid does not return its stock twice; reopening takes it again", async () => {
		const shop = await store();
		const stock = async () =>
			(await prisma.unitProduct.findUniqueOrThrow({ where: { id: shop.unitProductId } })).stock;
		await prisma.unitProduct.update({ data: { stock: 5 }, where: { id: shop.unitProductId } });
		const { id } = await shop.order({ items: [{ quantity: 2, unitProductId: shop.unitProductId }] });
		await expireUnpaid(shop, id);
		expect(await stock()).toBe(5);
		const { update } = panel();
		await update(shop.company.id, id, { status: "cancelado" });
		expect(await stock()).toBe(5);
		await prisma.order.update({ data: { status: "falta_de_pagamento" }, where: { id } });
		await update(shop.company.id, id, { status: "recebido" });
		expect(await stock()).toBe(3);
	});

	describe("simultaneous changes", () => {
		/** Sells 2 of 5 without a recipe, and lets something happen between the reading of the order and its change. */
		async function sold(status: string) {
			const shop = await store();
			await prisma.unitProduct.update({ data: { stock: 5 }, where: { id: shop.unitProductId } });
			const { id } = await shop.order({ items: [{ quantity: 2, unitProductId: shop.unitProductId }] });
			if (status === "cancelado") await panel().update(shop.company.id, id, { status });
			else await prisma.order.update({ data: { status }, where: { id } });
			await prisma.orderStatusEvent.deleteMany({ where: { orderId: id } });
			const change = (
				data: Parameters<UpdateOrderStatus["execute"]>[2],
				afterReading: () => Promise<unknown>,
				own = panel(),
			) => {
				const order = new Proxy(prisma.order, {
					get: (target, key) =>
						key === "findFirst"
							? async (args: Parameters<typeof prisma.order.findFirst>[0]) => {
									const row = await target.findFirst(args);
									await afterReading();
									return row;
								}
							: Reflect.get(target, key),
				});
				const client = new Proxy(prisma, {
					get: (target, key) => (key === "order" ? order : Reflect.get(target, key)),
				});
				return own.over(client).execute(shop.company.id, id, data);
			};
			const state = async () => ({
				events: (await prisma.orderStatusEvent.findMany({ where: { orderId: id } })).map(
					event => event.status,
				),
				status: (await saved(id)).status,
				stock: (await prisma.unitProduct.findUniqueOrThrow({ where: { id: shop.unitProductId } })).stock,
			});
			return { change, id, shop, state };
		}
		/** Releases everyone once `parties` arrived, so all of them read the same status. */
		function barrier(parties: number) {
			const { promise, resolve } = Promise.withResolvers<void>();
			let arrived = 0;
			return () => {
				arrived += 1;
				if (arrived === parties) resolve();
				return promise;
			};
		}

		test("the same change twice moves the stock, records and notifies once", async () => {
			for (const [from, to, stock] of [
				["recebido", "cancelado", 5],
				["cancelado", "recebido", 3],
				["recebido", "pronto", 3],
			] as const) {
				const { change, state } = await sold(from);
				const together = barrier(2);
				const own = panel();
				const results = await Promise.all([1, 2].map(() => change({ status: to }, together, own)));
				expect(results).toMatchObject([
					{ items: [{ quantity: 2 }], status: to },
					{ items: [{ quantity: 2 }], status: to },
				]);
				expect(await state()).toEqual({ events: [to], status: to, stock });
				expect(own.emails).toHaveLength(from === "cancelado" ? 0 : 1);
			}
		});

		test("different changes at once: one is applied and the other is refused", async () => {
			const { change, state } = await sold("recebido");
			const together = barrier(2);
			const results = await Promise.allSettled([
				change({ status: "cancelado" }, together),
				change({ status: "pronto" }, together),
			]);
			expect(results.map(result => result.status).sort()).toEqual(["fulfilled", "rejected"]);
			expect(results.find(result => result.status === "rejected")).toMatchObject({
				reason: { message: "INVALID_TRANSITION" },
			});
			const { events, status, stock } = await state();
			expect(events).toEqual([status]);
			expect(stock).toBe(status === "cancelado" ? 5 : 3);
		});

		test("an order that expires while staff cancel it returns its stock once", async () => {
			const { change, id, shop, state } = await sold("awaiting_payment");
			await expect(change({ status: "cancelado" }, () => expireUnpaid(shop, id))).rejects.toThrow(
				"INVALID_TRANSITION",
			);
			expect(await state()).toEqual({
				events: ["falta_de_pagamento"],
				status: "falta_de_pagamento",
				stock: 5,
			});
		});

		test("once the money went back, the order is cancelled even if the kitchen moved it meanwhile", async () => {
			const { change, id, shop, state } = await sold("recebido");
			await create.payment(await saved(id), { simpayPaymentId: "pay_1", status: "confirmed" });
			const own = panel();
			await change(
				{ status: "cancelado" },
				() => panel().update(shop.company.id, id, { status: "em_preparo" }),
				own,
			);
			expect(own.refunded).toHaveLength(1);
			expect(await state()).toEqual({ events: ["em_preparo", "cancelado"], status: "cancelado", stock: 3 });
			expect(own.emails).toMatchObject([{ status: "cancelado" }]);
		});
	});
});

/** Runs the expiration of the store's company two hours after the order. */
async function expireUnpaid({ company }: Store, orderId?: string) {
	if (orderId) await prisma.order.update({ data: { createdAt: ago(2 * HOUR) }, where: { id: orderId } });
	const previous = process.env.COMPANY_SLUG;
	process.env.COMPANY_SLUG = company.slug;
	try {
		return await new CancelExpiredUnpaidOrders(prisma).execute();
	} finally {
		if (previous === undefined) delete process.env.COMPANY_SLUG;
		else process.env.COMPANY_SLUG = previous;
	}
}

describe("expiring unpaid orders", () => {
	test("after one hour unpaid, the order ends, frees its stock and refreshes the board", async () => {
		const shop = await store();
		const other = await store();
		const stock = await ingredient(shop, { perUnit: 10, quantity: 100 });
		const { id } = await shop.order();
		const old = { createdAt: ago(61 * MINUTE) };
		const recent = await create.order(shop, { createdAt: ago(59 * MINUTE) });
		const paid = await create.order(shop, old);
		await create.payment(paid, { status: "confirmed" });
		const failed = await create.order(shop, old);
		await create.payment(failed, { status: "failed" });
		const foreign = await create.order(other, old);
		const refreshed: string[] = [];
		const unsubscribe = orderEvents.subscribe(shop.company.id, undefined, unitId => refreshed.push(unitId));
		try {
			expect(await expireUnpaid(shop, id)).toBe(2);
		} finally {
			unsubscribe();
		}
		expect(refreshed).toEqual([shop.unit.id, shop.unit.id]);
		expect(await stock()).toEqual({ quantity: 100, reserved: 0 });
		const statuses = await prisma.order.findMany({
			orderBy: { createdAt: "asc" },
			select: { id: true, status: true },
			where: { id: { in: [id, recent.id, paid.id, failed.id, foreign.id] } },
		});
		expect(new Map(statuses.map(order => [order.id, order.status]))).toEqual(
			new Map([
				[id, "falta_de_pagamento"],
				[recent.id, "awaiting_payment"],
				[paid.id, "awaiting_payment"],
				[failed.id, "falta_de_pagamento"],
				[foreign.id, "awaiting_payment"],
			]),
		);
		expect(await prisma.orderStatusEvent.findMany({ where: { orderId: failed.id } })).toMatchObject([
			{ status: "falta_de_pagamento" },
		]);
	});
});

describe("carts of buyers without an account", () => {
	const cart = ({ company, product, unit, unitProductId }: Store) => ({
		deliveryMethod: "pickup" as const,
		items: [
			{
				id: unitProductId,
				lineKey: unitProductId,
				note: "",
				options: [],
				priceCents: 1000,
				productId: product.id,
				quantity: 2,
				title: product.title,
			},
		],
		slug: company.slug,
		unitSlug: unit.slug,
	});

	test("the cart waits seven days and only the first account claims it", async () => {
		const shop = await store();
		const [buyer, rival] = [await create.customer(shop.company), await create.customer(shop.company)];
		const now = new Date();
		const { id } = await new CreateOrderDraft(prisma).execute(cart(shop), now);
		const claim = (userId: string, at: Date) => new ClaimOrderDraft(prisma).execute(userId, id, at);
		const deadline = now.getTime() + ORDER_DRAFT_TTL_MS;
		expect(ORDER_DRAFT_TTL_MS).toBe(7 * 24 * HOUR);
		await expect(claim(buyer.userId, new Date(deadline))).rejects.toThrow("DRAFT_NOT_FOUND");
		expect(await claim(buyer.userId, new Date(deadline - 1))).toEqual(cart(shop));
		expect(await claim(buyer.userId, now)).toEqual(cart(shop));
		await expect(claim(rival.userId, now)).rejects.toThrow("DRAFT_NOT_FOUND");
		expect(await orderCount(shop)).toBe(0);
	});

	test("saving a cart needs a selling unit of the store and clears the expired ones", async () => {
		const shop = await store();
		const other = await store();
		const drafts = new CreateOrderDraft(prisma);
		await expect(drafts.execute({ ...cart(shop), slug: "nenhuma" })).rejects.toThrow("COMPANY_NOT_FOUND");
		await expect(drafts.execute({ ...cart(shop), unitSlug: other.unit.slug })).rejects.toThrow(
			"UNIT_NOT_FOUND",
		);
		const expired = await drafts.execute(cart(shop), ago(ORDER_DRAFT_TTL_MS + MINUTE));
		const open = await drafts.execute(cart(shop), ago(ORDER_DRAFT_TTL_MS - MINUTE));
		await drafts.execute(cart(shop));
		const left = await prisma.orderDraft.findMany({ where: { id: { in: [expired.id, open.id] } } });
		expect(left.map(({ id }) => id)).toEqual([open.id]);
		await prisma.unit.update({ data: { active: false }, where: { id: shop.unit.id } });
		await expect(drafts.execute(cart(shop))).rejects.toThrow("UNIT_NOT_FOUND");
	});
});

describe("orders of the customer", () => {
	test("the history shows the newest first, without unpaid cancellations or other stores", async () => {
		const shop = await store();
		const other = await store();
		const elsewhere = await create.customer(other.company, { userId: shop.customer.userId });
		const old = await create.order(shop, {
			createdAt: ago(2 * HOUR),
			items: [shop, shop],
			status: "entregue",
		});
		const recent = await create.order(shop, { createdAt: ago(HOUR), status: "cancelado" });
		await create.payment(recent, { status: "confirmed" });
		const refunded = await create.order(shop, { createdAt: ago(HOUR / 2), status: "cancelado" });
		await create.payment(refunded, { status: "refunded" });
		await create.order(shop, { status: "cancelado" });
		await create.payment(await create.order(shop, { status: "cancelado" }), { status: "pending" });
		await create.order(shop, { status: "falta_de_pagamento" });
		await create.order({ customer: await create.customer(shop.company), unit: shop.unit });
		await create.order({ customer: elsewhere, unit: other.unit });
		const list = (slug: string) => new ListCustomerOrders(prisma).execute(shop.customer.userId, slug);
		expect(await list(shop.company.slug)).toMatchObject([
			{ id: refunded.id, itemsCount: 0, status: "cancelado" },
			{ id: recent.id, itemsCount: 0 },
			{ id: old.id, itemsCount: 2, total: 2000, unitName: shop.unit.name, unitSlug: shop.unit.slug },
		]);
		await expect(list("nenhuma")).rejects.toThrow("ORDER_NOT_FOUND");
	});

	test("the tracking shows images, options, reviews and the history of statuses", async () => {
		const shop = await store();
		await prisma.product.update({
			data: { imageUrl: "https://cdn.test/a.png" },
			where: { id: shop.product.id },
		});
		const plain = await create.product(shop.company, { units: [shop.unit] });
		const order = await create.order(shop, { items: [shop, { product: plain }], status: "entregue" });
		const track = (userId = shop.customer.userId, slug = shop.company.slug) =>
			new GetCustomerOrder(prisma).execute(userId, order.id, slug);
		const before = await track();
		// Orders older than the event log still show where they are.
		expect(before.statusEvents).toEqual([
			{ createdAt: order.createdAt, id: `${order.id}:created`, status: "entregue" },
		]);
		expect(before).toMatchObject({ hasOrderReview: false, reviewedProductIds: [] });
		expect(new Map(before.items.map(item => [item.productId, item.imageUrl]))).toEqual(
			new Map([
				[shop.product.id, "https://cdn.test/a.png"],
				[plain.id, null],
			]),
		);
		const review = { companyId: shop.company.id, customerId: shop.customer.id, orderId: order.id, rating: 5 };
		await prisma.review.create({ data: review });
		await prisma.productReview.create({ data: { ...review, productId: plain.id } });
		await prisma.orderStatusEvent.createMany({
			data: ["entregue", "recebido"].map((status, index) => ({
				createdAt: ago(index * HOUR),
				orderId: order.id,
				status,
			})),
		});
		await prisma.product.delete({ where: { id: shop.product.id } });
		const after = await track();
		expect(after).toMatchObject({ hasOrderReview: true, reviewedProductIds: [plain.id] });
		expect(after.statusEvents.map(({ status }) => status)).toEqual(["recebido", "entregue"]);
		expect(after.items.map(({ imageUrl }) => imageUrl)).toEqual([null, null]);
		const other = await store();
		await expect(track(other.customer.userId)).rejects.toThrow("ORDER_NOT_FOUND");
		await expect(track(undefined, other.company.slug)).rejects.toThrow("ORDER_NOT_FOUND");
		await expect(track(undefined, "nenhuma")).rejects.toThrow("ORDER_NOT_FOUND");
	});
});

/** Two fees on the order: one inside the item price, one shown at checkout. */
async function withFees(orderId: string) {
	const fee = (name: string, displayMode: string, amountCents: number) =>
		prisma.orderFeeSnapshot.create({
			data: { amountCents, applicationScope: "product", displayMode, name, orderId },
		});
	const [embedded, visible] = [
		await fee("Embutida", "embedded", 60),
		await fee("Serviço", "checkout_only", 40),
	];
	const { id: orderItemId } = await prisma.orderItem.findFirstOrThrow({ where: { orderId } });
	await prisma.orderItemFeeSnapshot.createMany({
		data: [embedded, visible].map(({ amountCents, id }) => ({
			amountCents,
			orderFeeSnapshotId: id,
			orderItemId,
			unitAmountCents: amountCents,
		})),
	});
	return { embedded, visible };
}

describe("the receipt", () => {
	const receipt = (shop: Pick<Store, "company">, orderId: string, unitIds?: string[]) =>
		new GetOrderReceipt(prisma).execute(shop.company.id, orderId, unitIds);

	test("prints the whole order, without the fees hidden in the price", async () => {
		const shop = await store();
		const address = await create.address(shop.customer);
		const cook = await create.staff(shop.company, "kitchen", { name: "Bia" });
		const order = await create.order(shop, {
			addressId: address.id,
			buyerFeeTotalCents: 100,
			deliveryFee: 500,
			deliveryMethod: "delivery",
			items: [shop],
			preparedById: cook.id,
			status: "em_preparo",
		});
		const { visible } = await withFees(order.id);
		await create.payment(order, { status: "confirmed" });
		await prisma.orderItemOption.create({
			data: {
				groupName: "Extra",
				optionName: "Mel",
				orderItemId: order.items[0]!.id,
				priceDeltaCents: 10,
				quantity: 2,
			},
		});
		expect(await receipt(shop, order.id)).toMatchObject({
			address: { addressLine: "Rua Dois", neighborhood: "Boa Vista" },
			buyerFeeTotalCents: 40,
			customer: { name: "Maria Silva", phone: shop.customer.user.phoneNumber },
			fees: [{ amountCents: 40, displayMode: "checkout_only", id: visible.id, name: "Serviço" }],
			isFirstOrder: true,
			items: [
				{
					options: [{ groupName: "Extra", optionName: "Mel", priceDeltaCents: 10, quantity: 2 }],
					total: 1000,
				},
			],
			payment: { amount: 1540, status: "confirmed" },
			preparedBy: { name: "Bia" },
			template: defaultReceiptTemplate,
			total: 1540,
		});
	});

	test("uses the template of the company and tolerates missing customer data", async () => {
		const template = { blocks: [{ id: "only", type: "total" }] };
		const company = await create.company({ receiptTemplate: template });
		const customer = await create.customer(company, { user: { name: null, phoneNumber: null } });
		const unit = await create.unit(company);
		const cook = await create.staff(company, "kitchen", { name: null });
		const order = await create.order({ customer, unit }, { preparedById: cook.id });
		expect(await receipt({ company } as never, order.id)).toMatchObject({
			address: null,
			customer: { name: "", phone: null },
			payment: null,
			preparedBy: { name: "" },
			template,
		});
		await prisma.customer.update({ data: { phone: "+5581933333333" }, where: { id: customer.id } });
		expect(await receipt({ company } as never, order.id)).toMatchObject({
			customer: { phone: "+5581933333333" },
		});
	});

	test("the first order is the first that counted, in this company", async () => {
		const shop = await store();
		for (const status of ["cancelado", "falta_de_pagamento"]) await create.order(shop, { status });
		const [first, second] = [await create.order(shop), await create.order(shop)];
		expect(await receipt(shop, first.id)).toMatchObject({ isFirstOrder: true });
		expect(await receipt(shop, second.id)).toMatchObject({ isFirstOrder: false });
	});

	test("another company, or staff of another unit, cannot print it; the platform can", async () => {
		const shop = await store();
		const other = await store();
		const { id } = await create.order(shop);
		const { id: elsewhere } = await create.unit(shop.company);
		await expect(receipt(other, id)).rejects.toThrow("ORDER_NOT_FOUND");
		for (const units of [[elsewhere], []])
			await expect(receipt(shop, id, units)).rejects.toThrow("ORDER_NOT_FOUND");
		expect(await receipt(shop, id, [elsewhere, shop.unit.id])).toMatchObject({ id });
		expect(await new GetOrderReceipt(prisma).execute(null, id)).toMatchObject({ id });
	});
});

describe("origin of the sales", () => {
	const metrics = (shop: Store, query = {}, unitIds?: string[]) =>
		new GetOriginMetrics(prisma).execute(shop.company.id, query, unitIds);
	async function sale(
		shop: Store,
		data: Parameters<typeof create.order>[1],
		payment: Parameters<typeof create.payment>[1] = {},
	) {
		const order = await create.order(shop, { status: "entregue", ...data });
		await create.payment(order, { status: "confirmed", ...payment });
		return order;
	}

	test("groups paid sales by campaign, the best first, with the company share net of refunds", async () => {
		const shop = await store();
		const instagram = {
			firstUtmCampaign: "natal",
			firstUtmContent: "video",
			firstUtmMedium: "social",
			firstUtmSource: "instagram",
		};
		await sale(shop, { ...instagram, subtotal: 1000 });
		await sale(
			shop,
			{ ...instagram, buyerFeeTotalCents: 100, refundedCents: 500, subtotal: 2001 },
			{ status: "partially_refunded" },
		);
		await sale(shop, { subtotal: 4000 });
		await sale(shop, { status: "cancelado", subtotal: 9000 });
		await sale(shop, { status: "falta_de_pagamento", subtotal: 9000 });
		await sale(shop, { subtotal: 9000 }, { status: "refunded" });
		await create.order(shop, { status: "entregue", subtotal: 9000 });
		await sale(await store(), { subtotal: 9000 });
		expect(await metrics(shop)).toEqual({
			origins: [
				{
					averageTicketCents: 4000,
					campaign: null,
					content: null,
					medium: null,
					orders: 1,
					revenueCents: 4000,
					source: null,
				},
				{
					averageTicketCents: 1251,
					campaign: "natal",
					content: "video",
					medium: "social",
					orders: 2,
					revenueCents: 2501,
					source: "instagram",
				},
			],
			totals: { averageTicketCents: 2167, orders: 3, revenueCents: 6501 },
		});
		expect(await metrics(await store())).toEqual({
			origins: [],
			totals: { averageTicketCents: 0, orders: 0, revenueCents: 0 },
		});
	});

	test("each filter keeps only the matching sales", async () => {
		const shop = await store();
		const secondUnit = await create.unit(shop.company);
		const named = await create.customer(shop.company, {
			phone: "+5581977776666",
			user: { name: "Joana Prado" },
		});
		const utm = {
			firstUtmCampaign: "natal",
			firstUtmContent: "video",
			firstUtmMedium: "social",
			firstUtmSource: "instagram",
		};
		const wanted = await create.order(
			{ customer: named, unit: secondUnit },
			{ ...utm, createdAt: ago(HOUR), status: "entregue", subtotal: 700 },
		);
		await create.payment(wanted, { status: "confirmed" });
		await sale(shop, { createdAt: ago(48 * HOUR), subtotal: 300 });
		const revenue = async (query: object, unitIds?: string[]) =>
			(await metrics(shop, query, unitIds)).totals.revenueCents;
		for (const query of [
			{ utmSource: "Instagram" },
			{ utmMedium: "Social" },
			{ utmCampaign: "Natal" },
			{ utmContent: "Video" },
			{ search: wanted.id },
			{ search: "joana" },
			{ search: "97777" },
			{ from: ago(2 * HOUR).toISOString() },
		])
			expect(await revenue(query)).toBe(700);
		expect(await revenue({ to: ago(2 * HOUR).toISOString() })).toBe(300);
		expect(await revenue({}, [secondUnit.id])).toBe(700);
		expect(await revenue({}, [])).toBe(0);
		// The platform sees every company.
		const all = await new GetOriginMetrics(prisma).execute(null, { search: wanted.id });
		expect(all.totals.orders).toBe(1);
	});
});

describe("the order board", () => {
	const list = (
		shop: Store,
		query: Parameters<ListOrders["execute"]>[1] = {},
		role?: "courier" | "manager" | "owner",
		userId?: string,
	) => new ListOrders(prisma).execute(shop.company.id, query, role, userId);
	const ids = async (orders: ReturnType<typeof list>) => (await orders).map(({ id }) => id);

	test("shows the current shift and what is still open from earlier ones, newest first", async () => {
		const shop = await store();
		const other = await store();
		const old = { createdAt: ago(10 * 24 * HOUR) };
		const pending = await create.order(shop, { ...old, status: "em_preparo" });
		await create.order(shop, { ...old, status: "entregue" });
		const today = await create.order(shop, { status: "entregue" });
		await create.order(other);
		expect(await ids(list(shop))).toEqual([today.id, pending.id]);
		const everywhere = await new ListOrders(prisma).execute(null, { unitId: other.unit.id });
		expect(everywhere).toHaveLength(1);
	});

	test("staff see their units; the courier, only their own deliveries", async () => {
		const shop = await store();
		const second = await create.unit(shop.company);
		const mine = await create.order(shop, { deliveryMethod: "delivery" });
		const pickup = await create.order(shop);
		const elsewhere = await create.order({ customer: shop.customer, unit: second });
		const manager = await create.staff(shop.company, "manager", { units: [shop.unit] });
		const courier = await create.staff(shop.company, "courier", { name: null, units: [shop.unit] });
		await prisma.delivery.create({
			data: { companyId: shop.company.id, courierId: courier.id, orderId: mine.id, unitId: shop.unit.id },
		});
		const colleague = await create.staff(shop.company, "courier", { units: [shop.unit] });
		const theirs = await create.order(shop, { deliveryMethod: "delivery" });
		await prisma.delivery.create({
			data: { companyId: shop.company.id, courierId: colleague.id, orderId: theirs.id, unitId: shop.unit.id },
		});
		expect((await ids(list(shop, {}, "manager", manager.id))).sort()).toEqual(
			[mine.id, pickup.id, theirs.id].sort(),
		);
		expect(await ids(list(shop, { unitId: second.id }, "manager", manager.id))).toEqual([]);
		expect(await list(shop, {}, "courier", courier.id)).toMatchObject([
			{ delivery: { courierId: courier.id, courierName: "" }, id: mine.id },
		]);
		expect((await ids(list(shop, {}, "owner", manager.id))).sort()).toEqual(
			[mine.id, pickup.id, theirs.id, elsewhere.id].sort(),
		);
	});

	test("each filter keeps only the matching orders, alone or with a search", async () => {
		const shop = await store();
		const coupon = await prisma.coupon.create({
			data: { code: "DEZ", companyId: shop.company.id, type: "percent", value: 10 },
		});
		const named = await create.customer(shop.company, {
			phone: "+5581955554444",
			user: { name: "Joana Prado" },
		});
		const wanted = await create.order(
			{ customer: named, unit: shop.unit },
			{
				couponId: coupon.id,
				deliveryMethod: "delivery",
				firstUtmCampaign: "natal",
				firstUtmContent: "video",
				firstUtmMedium: "social",
				firstUtmSource: "instagram",
				status: "pronto",
			},
		);
		const plain = await create.order(shop, { status: "recebido" });
		for (const query of [
			{ deliveryMethod: "delivery" as const },
			{ status: "pronto" },
			{ hasCoupon: true },
			{ search: "JOANA" },
			{ search: "95555" },
			{ search: wanted.id },
			{ customerId: named.id },
			{ customerId: named.id, search: "joana" },
			{ utmCampaign: "Natal" },
			{ utmContent: "Video" },
			{ utmMedium: "Social" },
			{ utmSource: "Instagram" },
		])
			expect(await ids(list(shop, query))).toEqual([wanted.id]);
		expect(await ids(list(shop, { hasCoupon: false }))).toEqual([plain.id]);
		expect(await list(shop, { hasCoupon: true })).toMatchObject([
			{
				couponCode: "DEZ",
				couponType: "percent",
				couponValue: 10,
				origin: { first: { source: "instagram" } },
			},
		]);
	});

	test("dates select shifts, while timestamps keep their exact limits", async () => {
		// Opens at 18:00 and closes at 02:00 every day, in UTC.
		const shop = await store({
			hours: {
				create: Array.from({ length: 7 }, (_, weekday) => ({ closesAt: "02:00", opensAt: "18:00", weekday })),
			},
			timeZone: "UTC",
		} as never);
		const at = (createdAt: string) =>
			create.order(shop, { createdAt: new Date(createdAt), status: "entregue" });
		const before = await at("2026-03-22T17:59:59Z");
		const opening = await at("2026-03-22T18:00:00Z");
		const dawn = await at("2026-03-23T01:00:00Z");
		const next = await at("2026-03-23T18:00:00Z");
		expect(await ids(list(shop, { from: "2026-03-22", to: "2026-03-22" }))).toEqual([dawn.id, opening.id]);
		expect(await ids(list(shop, { from: "2026-03-23" }))).toEqual([next.id]);
		expect(await ids(list(shop, { to: "2026-03-21" }))).toEqual([before.id]);
		expect(await ids(list(shop, { from: "2026-03-23T00:00:00Z", to: "2026-03-23T18:00:00Z" }))).toEqual([
			next.id,
			dawn.id,
		]);
		expect(await ids(list(shop, { to: "2026-03-22T18:00:00Z" }))).toEqual([opening.id, before.id]);
	});

	test("each order carries what the board shows, without the fees hidden in the price", async () => {
		const shop = await store();
		await prisma.product.update({
			data: { imageUrl: "https://cdn.test/a.png" },
			where: { id: shop.product.id },
		});
		const plain = await create.product(shop.company, { units: [shop.unit] });
		const customer = await create.customer(shop.company, { user: { name: null } });
		const [courier, cook] = [
			await create.staff(shop.company, "courier", { name: "Rui" }),
			await create.staff(shop.company, "kitchen", { name: null }),
		];
		const order = await create.order(
			{ customer, unit: shop.unit },
			{ buyerFeeTotalCents: 100, items: [shop], preparedById: cook.id, status: "pronto" },
		);
		await withFees(order.id);
		await create.payment(order, { netAmountCents: 950, status: "confirmed" });
		await prisma.delivery.create({
			data: { companyId: shop.company.id, courierId: courier.id, orderId: order.id, unitId: shop.unit.id },
		});
		const bare = await create.order(shop, { items: [{ product: plain }], status: "recebido" });
		const rows = new Map((await list(shop)).map(row => [row.id, row]));
		expect(rows.get(order.id)).toMatchObject({
			buyerFeeTotalCents: 40,
			customerName: "",
			customerPhone: null,
			delivery: { courierName: "Rui" },
			fees: [{ name: "Serviço" }],
			items: [
				{ displayTotal: 1000, feeSnapshots: [{ amountCents: 40 }], imageUrl: "https://cdn.test/a.png" },
			],
			merchantAmountCents: 950,
			payment: { status: "confirmed" },
			preparedBy: { name: "" },
			total: 1040,
		});
		expect(rows.get(bare.id)).toMatchObject({
			couponCode: null,
			couponType: null,
			couponValue: null,
			customerName: "Maria Silva",
			delivery: null,
			items: [{ imageUrl: null }],
			origin: null,
			payment: null,
			preparedBy: null,
		});
		await prisma.product.delete({ where: { id: plain.id } });
		await prisma.user.update({ data: { name: "Ana" }, where: { id: cook.id } });
		const later = new Map((await list(shop)).map(row => [row.id, row]));
		expect(later.get(bare.id)).toMatchObject({ items: [{ imageUrl: null }] });
		expect(later.get(order.id)).toMatchObject({ preparedBy: { name: "Ana" } });
	});

	test("closing the day marks only this company and leaves its orders alone", async () => {
		const shop = await store();
		const other = await store();
		const { id } = await create.order(shop, { status: "em_preparo" });
		const { orderBoardStartedAt } = await new CloseOrdersDay(prisma).execute(shop.company.id);
		const company = (each: Store) => prisma.company.findUniqueOrThrow({ where: { id: each.company.id } });
		expect((await company(shop)).orderBoardStartedAt?.toISOString()).toBe(orderBoardStartedAt);
		expect((await company(other)).orderBoardStartedAt).toBeNull();
		expect(await prisma.order.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "em_preparo" });
		await expect(new CloseOrdersDay(prisma).execute(null)).rejects.toThrow("FORBIDDEN");
	});
});
