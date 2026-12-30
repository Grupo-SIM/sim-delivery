import { beforeEach, describe, expect, test } from "bun:test";
import { InventoryLifecycle, type ReservableOrderItem } from "../../src/modules/inventory/lifecycle";
import { InventoryService } from "../../src/modules/inventory/service";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

type Company = Awaited<ReturnType<typeof create.company>>;
const service = new InventoryService(prisma);
let company: Company;
let other: Company;
let unit: Awaited<ReturnType<typeof create.unit>>;
let secondUnit: typeof unit;
let otherUnit: typeof unit;
let userId: string;

beforeEach(async () => {
	[company, other] = await Promise.all([create.company(), create.company()]);
	[unit, secondUnit, otherUnit] = await Promise.all([
		create.unit(company, { name: "Boa Viagem" }),
		create.unit(company, { name: "Casa Forte" }),
		create.unit(other),
	]);
	userId = (await create.staff(company, "owner")).id;
});

let sequence = 0;
const item = (name = `Insumo ${++sequence}`, owner = company) =>
	service.createItem(owner.id, { name, unit: "gram" });
const move = (
	inventoryItemId: string,
	type: "adjustment" | "entry" | "loss",
	quantity: number,
	unitCostCents?: number,
	{ id: unitId } = unit,
) => service.createMovement(company.id, userId, { inventoryItemId, quantity, type, unitCostCents, unitId });
const balance = async (inventoryItemId: string, { id: unitId } = unit) => {
	const row = await prisma.unitInventoryBalance.findUnique({
		where: { unitId_inventoryItemId: { inventoryItemId, unitId } },
	});
	return (
		row && {
			cost: Number(row.averageCostCents),
			quantity: Number(row.quantity),
			reserved: Number(row.reservedQuantity),
		}
	);
};

describe("items", () => {
	test("a repeated name in the same company is refused with its own code", async () => {
		const first = await service.createItem(company.id, { name: "Açúcar", unit: "gram" });
		await expect(service.createItem(company.id, { name: "  Açúcar  ", unit: "gram" })).rejects.toMatchObject({
			message: "INVENTORY_ITEM_NAME_TAKEN",
		});
		const second = await service.createItem(company.id, { name: "Sal", unit: "gram" });
		await expect(service.updateItem(company.id, second.id, { name: first.name })).rejects.toMatchObject({
			message: "INVENTORY_ITEM_NAME_TAKEN",
		});
	});

	test("the name is trimmed, and the same name may exist in another company", async () => {
		expect(await item("  Açaí  ")).toMatchObject({ active: true, companyId: company.id, name: "Açaí" });
		expect(await item("Açaí", other)).toMatchObject({ companyId: other.id });
	});

	test("can be renamed or switched off, but only by their company", async () => {
		const { id } = await item("Leite");
		expect(await service.updateItem(company.id, id, { name: " Leite em pó " })).toMatchObject({
			active: true,
			name: "Leite em pó",
		});
		expect(await service.updateItem(company.id, id, { active: false })).toMatchObject({
			active: false,
			name: "Leite em pó",
		});
		await expect(service.updateItem(other.id, id, { active: true })).rejects.toMatchObject({
			message: "INVENTORY_ITEM_NOT_FOUND",
		});
		expect(await prisma.inventoryItem.findUniqueOrThrow({ where: { id } })).toMatchObject({ active: false });
	});

	test("are filtered by state, by part of the name and by the units of who asks", async () => {
		const [banana, granola, off] = [await item("Banana"), await item("Granola"), await item("Banana velha")];
		await item("Banana", other);
		await service.updateItem(company.id, off.id, { active: false });
		await move(banana.id, "entry", 1, 10);
		await move(granola.id, "entry", 1, 10, secondUnit);
		const ids = async (...args: Parameters<InventoryService["listItems"]>) =>
			(await service.listItems(...args)).map(({ id }) => id).sort();
		expect(await ids(company.id, {})).toEqual([banana.id, granola.id, off.id].sort());
		expect(await ids(company.id, { active: true })).toEqual([banana.id, granola.id].sort());
		expect(await ids(company.id, { active: false })).toEqual([off.id]);
		expect(await ids(company.id, { search: "bAnAnA" })).toEqual([banana.id, off.id].sort());
		expect(await ids(company.id, {}, [unit.id])).toEqual([banana.id]);
	});
});

test("settings start with a default and are kept per company", async () => {
	expect(await service.getSettings(company.id)).toEqual({ consumptionWindowDays: 30, coverageTargetDays: 7 });
	await service.updateSettings(company.id, { consumptionWindowDays: 10, coverageTargetDays: 3 });
	await service.updateSettings(company.id, { consumptionWindowDays: 15, coverageTargetDays: 5 });
	expect(await service.getSettings(company.id)).toMatchObject({
		consumptionWindowDays: 15,
		coverageTargetDays: 5,
	});
	expect(await service.getSettings(other.id)).toMatchObject({ consumptionWindowDays: 30 });
});

describe("movements", () => {
	test("entries average the cost by quantity, and losses and corrections keep it", async () => {
		const { id } = await item();
		expect(await move(id, "entry", 10, 100)).toMatchObject({
			balanceAfter: 10,
			quantity: 10,
			reason: "",
			unitCostCents: 100,
			unitName: "Boa Viagem",
			userId,
		});
		await move(id, "entry", 30, 200);
		expect(await balance(id)).toEqual({ cost: 175, quantity: 40, reserved: 0 });
		expect(await move(id, "loss", 5)).toMatchObject({ balanceAfter: 35, quantity: -5, unitCostCents: null });
		expect(await move(id, "adjustment", 12)).toMatchObject({ balanceAfter: 12, quantity: -23 });
		expect(await balance(id)).toEqual({ cost: 175, quantity: 12, reserved: 0 });
	});

	test("an entry over a negative balance takes the new cost instead of averaging debt", async () => {
		const { id } = await item();
		await move(id, "entry", 1, 500);
		await move(id, "loss", 5);
		await move(id, "entry", 10, 100);
		expect(await balance(id)).toEqual({ cost: 100, quantity: 6, reserved: 0 });
	});

	test("simultaneous entries are all counted", async () => {
		const { id } = await item();
		// The first ones also compete to create the balance.
		await Promise.all(Array.from({ length: 8 }, () => move(id, "entry", 1, 100)));
		expect(await balance(id)).toEqual({ cost: 100, quantity: 8, reserved: 0 });
	});

	test("the reason is trimmed when given", async () => {
		const { id } = await item();
		const movement = await service.createMovement(company.id, userId, {
			inventoryItemId: id,
			quantity: 1,
			reason: " quebrou ",
			type: "loss",
			unitId: unit.id,
		});
		expect(movement.reason).toBe("quebrou");
	});

	test("an entry needs a positive quantity and a cost, which may be zero", async () => {
		const { id } = await item();
		for (const [quantity, cost] of [
			[0, 100],
			[-1, 100],
			[1, undefined],
		] as const)
			await expect(move(id, "entry", quantity, cost)).rejects.toMatchObject({
				message: "INVENTORY_ENTRY_COST_REQUIRED",
			});
		expect(await balance(id)).toBeNull();
		await move(id, "entry", 1, 0);
		expect(await balance(id)).toMatchObject({ cost: 0, quantity: 1 });
	});

	test("the unit and the item have to belong to the company", async () => {
		const [mine, foreign] = [await item(), await item(undefined, other)];
		for (const attempt of [
			() => move(foreign.id, "entry", 1, 1),
			() => move(mine.id, "entry", 1, 1, otherUnit),
		])
			await expect(attempt()).rejects.toMatchObject({ message: "INVENTORY_SCOPE_INVALID" });
		expect(await prisma.inventoryMovement.count({ where: { unitId: { in: [unit.id, otherUnit.id] } } })).toBe(
			0,
		);
	});

	test("the history filters by unit, item, type, reason and period, within the caller's units", async () => {
		const [first, second] = [await item(), await item()];
		const entry = await move(first.id, "entry", 5, 10);
		const loss = await service.createMovement(company.id, userId, {
			inventoryItemId: second.id,
			quantity: 1,
			reason: "Validade vencida",
			type: "loss",
			unitId: secondUnit.id,
		});
		await prisma.inventoryMovement.update({
			data: { createdAt: new Date("2030-01-10T00:00:00Z") },
			where: { id: loss.id },
		});
		const ids = async (
			query: Parameters<InventoryService["listMovements"]>[1],
			units?: string[],
			owner = company,
		) => (await service.listMovements(owner.id, query, units)).map(({ id }) => id);
		expect(await ids({})).toEqual([loss.id, entry.id]);
		expect(await ids({ unitId: unit.id })).toEqual([entry.id]);
		expect(await ids({ inventoryItemId: second.id })).toEqual([loss.id]);
		expect(await ids({ type: "entry" })).toEqual([entry.id]);
		expect(await ids({ search: "VENCIDA" })).toEqual([loss.id]);
		expect(await ids({ startDate: "2030-01-10T00:00:00Z" })).toEqual([loss.id]);
		expect(await ids({ startDate: "2030-01-10T00:00:01Z" })).toEqual([]);
		expect(await ids({ endDate: "2030-01-09T00:00:00Z" })).toEqual([entry.id]);
		expect(await ids({}, [secondUnit.id])).toEqual([loss.id]);
		expect(await ids({}, undefined, other)).toEqual([]);
		expect(await service.listMovements(company.id, { type: "entry" })).toMatchObject([
			{ balanceAfter: 5, inventoryItemName: first.name, quantity: 5, unitCostCents: 10, unitName: unit.name },
		]);
		expect(await service.listMovements(company.id, { type: "loss" })).toMatchObject([
			{ unitCostCents: null },
		]);
	});
});

describe("overview", () => {
	test("compares the available stock with the consumption of the window", async () => {
		await service.updateSettings(company.id, { consumptionWindowDays: 10, coverageTargetDays: 5 });
		const [tracked, idle, inactive] = [await item("Cupuaçu"), await item("Guaraná"), await item("Velho")];
		await service.updateItem(company.id, inactive.id, { active: false });
		await move(tracked.id, "entry", 60, 100);
		await move(tracked.id, "loss", 10);
		await prisma.unitInventoryBalance.updateMany({
			data: { reservedQuantity: 45 },
			where: { inventoryItemId: tracked.id },
		});
		// Consumption older than the window does not count.
		const old = await move(tracked.id, "loss", 0);
		await prisma.inventoryMovement.update({
			data: { createdAt: new Date(Date.now() - 11 * 86_400_000), quantity: -1000 },
			where: { id: old.id },
		});
		const { items, settings } = await service.overview(company.id, { unitId: unit.id });
		expect(settings).toMatchObject({ consumptionWindowDays: 10 });
		expect(items).toHaveLength(2);
		// 50 in stock, 45 reserved, 10 used in 10 days: 5 left last 5 days, exactly the target.
		expect(items[0]).toMatchObject({
			alert: false,
			averageCostCents: 100,
			consumptionPerDay: 1,
			coverageDays: 5,
			inventoryItemId: tracked.id,
			quantity: 50,
			reservedQuantity: 45,
			valueCents: 5000,
		});
		expect(items[1]).toMatchObject({
			alert: false,
			coverageDays: null,
			inventoryItemId: idle.id,
			quantity: 0,
			valueCents: 0,
		});
	});

	test("filters low, negative and no-history rows, and searches names and numbers", async () => {
		await service.updateSettings(company.id, { consumptionWindowDays: 1, coverageTargetDays: 5 });
		const [low, negative, idle] = [await item("Baixo"), await item("Negativo"), await item("Parado")];
		await move(low.id, "entry", 14, 1234);
		await move(low.id, "loss", 7);
		await move(negative.id, "loss", 3);
		const names = async (query: Parameters<InventoryService["overview"]>[1]) =>
			(await service.overview(company.id, { unitId: unit.id, ...query })).items.map(
				row => row.inventoryItemName,
			);
		expect(await names({ status: "all" })).toEqual(["Baixo", "Negativo", "Parado"]);
		expect(await names({ status: "low" })).toEqual(["Baixo", "Negativo"]);
		expect(await names({ status: "negative" })).toEqual(["Negativo"]);
		expect(await names({ status: "no_history" })).toEqual([idle.name]);
		expect(await names({ search: " BAIXO " })).toEqual(["Baixo"]);
		expect(await names({ search: "12.34" })).toEqual(["Baixo"]);
		expect(await names({ search: "sem histórico" })).toEqual(["Parado"]);
		expect(await names({ search: "Baixo", status: "negative" })).toEqual([]);
	});

	test("shows only the caller's units and never another company", async () => {
		await item("Meu");
		await item("Alheio", other);
		const rows = async (...args: Parameters<InventoryService["overview"]>) =>
			(await service.overview(...args)).items.map(row => [row.unitName, row.inventoryItemName]);
		expect(await rows(company.id, {})).toEqual([
			["Boa Viagem", "Meu"],
			["Casa Forte", "Meu"],
		]);
		expect(await rows(company.id, {}, [secondUnit.id])).toEqual([["Casa Forte", "Meu"]]);
	});
});

/** Product on sale in `unit` with a shared and a local option. */
async function menu(stock: number | null = null) {
	const product = await create.product(company, { units: [unit] });
	const unitProductId = product.unitProducts[0]!.id;
	await prisma.unitProduct.update({ data: { stock }, where: { id: unitProductId } });
	const group = await prisma.optionGroup.create({
		data: { name: "Extras", options: { create: { name: "Granola" } }, productId: product.id },
		include: { options: true },
	});
	const local = await prisma.unitProductAdditionalOption.create({
		data: { groupId: group.id, name: "Só aqui", unitProductId },
	});
	return { localOptionId: local.id, optionId: group.options[0]!.id, product, unitProductId };
}

describe("recipes", () => {
	test("a product recipe replaces the previous one, with the changes made by each option", async () => {
		const { optionId, product } = await menu();
		const [milk, sugar] = [await item(), await item()];
		expect(await service.getProductRecipe(company.id, product.id)).toEqual({
			ingredients: [],
			optionDeltas: [],
		});
		await service.putProductRecipe(company.id, product.id, {
			ingredients: [
				{ inventoryItemId: milk.id, quantity: 2 },
				{ inventoryItemId: sugar.id, quantity: 1 },
			],
			optionDeltas: [{ ingredients: [{ inventoryItemId: sugar.id, quantityDelta: -0.5 }], optionId }],
		});
		const replaced = {
			ingredients: [{ inventoryItemId: milk.id, quantity: 3 }],
			optionDeltas: [{ ingredients: [{ inventoryItemId: milk.id, quantityDelta: 1.5 }], optionId }],
		};
		expect(await service.putProductRecipe(company.id, product.id, replaced)).toEqual(replaced);
		expect(
			await service.putProductRecipe(company.id, product.id, { ingredients: [], optionDeltas: [] }),
		).toEqual({ ingredients: [], optionDeltas: [] });
	});

	test("refuses the same ingredient twice, on the product or on an option", async () => {
		const { optionId, localOptionId, product, unitProductId } = await menu();
		const milk = await item();
		for (const recipe of [
			{
				ingredients: [
					{ inventoryItemId: milk.id, quantity: 1 },
					{ inventoryItemId: milk.id, quantity: 2 },
				],
				optionDeltas: [],
			},
			{
				ingredients: [],
				optionDeltas: [
					{
						ingredients: [
							{ inventoryItemId: milk.id, quantityDelta: 1 },
							{ inventoryItemId: milk.id, quantityDelta: 2 },
						],
						optionId,
					},
				],
			},
		])
			await expect(service.putProductRecipe(company.id, product.id, recipe)).rejects.toMatchObject({
				message: "DUPLICATE_RECIPE_INGREDIENT",
			});
		await expect(
			service.putLocalOptionRecipe(company.id, unit.id, unitProductId, localOptionId, {
				ingredients: [
					{ inventoryItemId: milk.id, quantityDelta: 1 },
					{ inventoryItemId: milk.id, quantityDelta: 2 },
				],
			}),
		).rejects.toMatchObject({ message: "DUPLICATE_RECIPE_INGREDIENT" });
	});

	test("refuses items and options that are not the product's, keeping the recipe", async () => {
		const [mine, another] = [await menu(), await menu()];
		const [milk, foreign, off] = [await item(), await item(undefined, other), await item()];
		await service.updateItem(company.id, off.id, { active: false });
		const recipe = { ingredients: [{ inventoryItemId: milk.id, quantity: 2 }], optionDeltas: [] };
		await service.putProductRecipe(company.id, mine.product.id, recipe);
		for (const { id } of [foreign, off])
			await expect(
				service.putProductRecipe(company.id, mine.product.id, {
					ingredients: [{ inventoryItemId: id, quantity: 1 }],
					optionDeltas: [],
				}),
			).rejects.toMatchObject({ message: "INVENTORY_SCOPE_INVALID" });
		await expect(
			service.putProductRecipe(company.id, mine.product.id, {
				ingredients: [],
				optionDeltas: [{ ingredients: [], optionId: another.optionId }],
			}),
		).rejects.toMatchObject({ message: "INVALID_RECIPE_OPTION" });
		for (const attempt of [
			() => service.getProductRecipe(other.id, mine.product.id),
			() => service.putProductRecipe(other.id, mine.product.id, { ingredients: [], optionDeltas: [] }),
		])
			await expect(attempt()).rejects.toMatchObject({ message: "PRODUCT_NOT_FOUND" });
		expect(await service.getProductRecipe(company.id, mine.product.id)).toEqual(recipe);
	});

	test("an option of one unit has its own recipe, reachable only through its company, unit and product", async () => {
		const { localOptionId, unitProductId } = await menu();
		const [milk, foreign] = [await item(), await item(undefined, other)];
		const recipe = { ingredients: [{ inventoryItemId: milk.id, quantityDelta: 2 }] };
		expect(
			await service.putLocalOptionRecipe(company.id, unit.id, unitProductId, localOptionId, recipe),
		).toEqual(recipe);
		await expect(
			service.putLocalOptionRecipe(company.id, unit.id, unitProductId, localOptionId, {
				ingredients: [{ inventoryItemId: foreign.id, quantityDelta: 1 }],
			}),
		).rejects.toMatchObject({ message: "INVENTORY_SCOPE_INVALID" });
		const elsewhere = await menu();
		for (const [owner, where, product] of [
			[other.id, unit.id, unitProductId],
			[company.id, secondUnit.id, unitProductId],
			[company.id, unit.id, elsewhere.unitProductId],
		] as const)
			await expect(
				service.putLocalOptionRecipe(owner, where, product, localOptionId, { ingredients: [] }),
			).rejects.toMatchObject({ message: "LOCAL_OPTION_NOT_FOUND" });
		expect(await service.getLocalOptionRecipe(company.id, unit.id, unitProductId, localOptionId)).toEqual(
			recipe,
		);
		expect(
			await service.putLocalOptionRecipe(company.id, unit.id, unitProductId, localOptionId, {
				ingredients: [],
			}),
		).toEqual({ ingredients: [] });
	});
});

describe("stock of an order", () => {
	type Menu = Awaited<ReturnType<typeof menu>>;
	/** Order of `quantity` of the product; `reserve` runs as checkout does. */
	async function ordered(
		{ product, unitProductId }: Menu,
		quantity: number,
		options: ReservableOrderItem["options"] = [],
	) {
		const { stock } = await prisma.unitProduct.findUniqueOrThrow({ where: { id: unitProductId } });
		const order = await create.order(
			{ customer: await create.customer(company), unit },
			{ items: [{ product, quantity }] },
		);
		const orderItemId = order.items[0]!.id;
		const reserve = () =>
			prisma.$transaction(tx =>
				InventoryLifecycle.reserve(tx, order.id, unit.id, [
					{ legacyStock: stock, options, orderItemId, productId: product.id, quantity, unitProductId },
				]),
			);
		return { id: order.id, orderItemId, reserve };
	}
	const run = <T>(work: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<T>) =>
		prisma.$transaction(work);
	const stockOf = async ({ unitProductId }: Menu) =>
		(await prisma.unitProduct.findUniqueOrThrow({ where: { id: unitProductId } })).stock;

	test("the recipe is reserved with the chosen options, and its cost goes to the order item", async () => {
		const sold = await menu();
		const [milk, sugar] = [await item(), await item()];
		await move(milk.id, "entry", 100, 10);
		await move(sugar.id, "entry", 100, 4);
		await service.putProductRecipe(company.id, sold.product.id, {
			ingredients: [
				{ inventoryItemId: milk.id, quantity: 5 },
				{ inventoryItemId: sugar.id, quantity: 1 },
			],
			optionDeltas: [
				{
					ingredients: [
						{ inventoryItemId: milk.id, quantityDelta: 2 },
						// Takes out more than there is: never a negative reservation.
						{ inventoryItemId: sugar.id, quantityDelta: -3 },
					],
					optionId: sold.optionId,
				},
			],
		});
		await service.putLocalOptionRecipe(company.id, unit.id, sold.unitProductId, sold.localOptionId, {
			ingredients: [{ inventoryItemId: milk.id, quantityDelta: 1 }],
		});
		const order = await ordered(sold, 2, [
			{ optionId: sold.optionId, quantity: 2 },
			{ optionId: sold.localOptionId, quantity: 1 },
			{ optionId: "sem-receita", quantity: 1 },
		]);
		// (5 + 2x2 + 1) x 2 of milk, at 10 cents.
		expect(await order.reserve()).toEqual(new Map([[order.orderItemId, 200]]));
		expect(await balance(milk.id)).toEqual({ cost: 10, quantity: 100, reserved: 20 });
		expect(await balance(sugar.id)).toMatchObject({ reserved: 0 });
	});

	test("two items sharing an ingredient reserve its sum, or nothing at all", async () => {
		const [first, second] = [await menu(), await menu()];
		const milk = await item();
		await move(milk.id, "entry", 5, 10);
		for (const { product } of [first, second])
			await service.putProductRecipe(company.id, product.id, {
				ingredients: [{ inventoryItemId: milk.id, quantity: 1 }],
				optionDeltas: [],
			});
		const order = await create.order(
			{ customer: await create.customer(company), unit },
			{ items: [{ product: first.product }, { product: second.product }] },
		);
		const reserve = (quantity: number) =>
			run(tx =>
				InventoryLifecycle.reserve(
					tx,
					order.id,
					unit.id,
					[first, second].map(({ product, unitProductId }, index) => ({
						legacyStock: null,
						options: [],
						orderItemId: order.items.find(row => row.productId === product.id)!.id,
						productId: product.id,
						quantity: index ? quantity : 3,
						unitProductId,
					})),
				),
			);
		await expect(reserve(3)).rejects.toMatchObject({ message: "INSUFFICIENT_STOCK" });
		expect(await balance(milk.id)).toMatchObject({ reserved: 0 });
		const costs = await reserve(2);
		expect([...costs.values()].sort()).toEqual([20, 30]);
		expect(await balance(milk.id)).toMatchObject({ reserved: 5 });
	});

	test("the last unit goes to only one of two simultaneous orders", async () => {
		const [counted, recipe] = [await menu(1), await menu()];
		const milk = await item();
		await move(milk.id, "entry", 1, 10);
		await service.putProductRecipe(company.id, recipe.product.id, {
			ingredients: [{ inventoryItemId: milk.id, quantity: 1 }],
			optionDeltas: [],
		});
		for (const sold of [counted, recipe]) {
			const orders = [await ordered(sold, 1), await ordered(sold, 1)];
			const results = await Promise.allSettled(orders.map(order => order.reserve()));
			expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
			expect(results.find(result => result.status === "rejected")).toMatchObject({
				reason: { message: "INSUFFICIENT_STOCK" },
			});
		}
		expect(await stockOf(counted)).toBe(0);
		expect(await balance(milk.id)).toMatchObject({ reserved: 1 });
	});

	test("without a recipe the counted stock is used, and an uncounted one never blocks", async () => {
		const [counted, uncounted] = [await menu(3), await menu()];
		const order = await ordered(counted, 3);
		expect(await order.reserve()).toEqual(new Map());
		expect(await stockOf(counted)).toBe(0);
		await expect((await ordered(counted, 1)).reserve()).rejects.toMatchObject({
			message: "INSUFFICIENT_STOCK",
		});
		const free = await ordered(uncounted, 99);
		await free.reserve();
		expect(await stockOf(uncounted)).toBeNull();

		await run(tx => InventoryLifecycle.release(tx, order.id));
		await run(tx => InventoryLifecycle.release(tx, free.id));
		expect(await stockOf(counted)).toBe(3);
		expect(await stockOf(uncounted)).toBeNull();

		await run(tx => InventoryLifecycle.restore(tx, order.id, unit.id));
		await run(tx => InventoryLifecycle.restore(tx, free.id, unit.id));
		expect(await stockOf(counted)).toBe(0);
		await prisma.unitProduct.update({ data: { stock: 2 }, where: { id: counted.unitProductId } });
		await expect(run(tx => InventoryLifecycle.restore(tx, order.id, unit.id))).rejects.toMatchObject({
			message: "INSUFFICIENT_STOCK",
		});
		expect(await stockOf(counted)).toBe(2);
	});

	async function reservedMilk(quantity = 4) {
		const sold = await menu();
		const milk = await item();
		await move(milk.id, "entry", 10, 25);
		await service.putProductRecipe(company.id, sold.product.id, {
			ingredients: [{ inventoryItemId: milk.id, quantity: 1 }],
			optionDeltas: [],
		});
		const order = await ordered(sold, quantity);
		await order.reserve();
		return { milk, order, sold };
	}
	const statuses = async (orderId: string) =>
		(await prisma.inventoryReservation.findMany({ where: { orderId } })).map(({ status }) => status);

	test("cancelling gives the reservation and its cost back, once", async () => {
		const { milk, order } = await reservedMilk();
		// The cost of the reservation counts, not today's.
		await move(milk.id, "entry", 10, 75);
		expect(await run(tx => InventoryLifecycle.release(tx, order.id))).toEqual(
			new Map([[order.orderItemId, 100]]),
		);
		expect(await balance(milk.id)).toMatchObject({ quantity: 20, reserved: 0 });
		expect(await statuses(order.id)).toEqual(["released"]);
		expect(await run(tx => InventoryLifecycle.release(tx, order.id))).toEqual(new Map());
		expect(await balance(milk.id)).toMatchObject({ reserved: 0 });
	});

	test("reopening reserves again with the same cost, only while there is stock", async () => {
		const { milk, order } = await reservedMilk();
		await run(tx => InventoryLifecycle.release(tx, order.id));
		await move(milk.id, "adjustment", 3);
		await expect(run(tx => InventoryLifecycle.restore(tx, order.id, unit.id))).rejects.toMatchObject({
			message: "INSUFFICIENT_STOCK",
		});
		expect(await statuses(order.id)).toEqual(["released"]);
		await move(milk.id, "adjustment", 4);
		expect(await run(tx => InventoryLifecycle.restore(tx, order.id, unit.id))).toEqual(
			new Map([[order.orderItemId, 100]]),
		);
		expect(await balance(milk.id)).toMatchObject({ quantity: 4, reserved: 4 });
		expect(await statuses(order.id)).toEqual(["reserved"]);
	});

	test("preparing takes the ingredients out of stock once, and a later cancellation keeps the waste", async () => {
		const { milk, order } = await reservedMilk();
		await run(tx => InventoryLifecycle.consume(tx, order.id, userId));
		await run(tx => InventoryLifecycle.consume(tx, order.id, userId));
		expect(await balance(milk.id)).toMatchObject({ quantity: 6, reserved: 0 });
		const movements = await prisma.inventoryMovement.findMany({ where: { orderId: order.id } });
		expect(
			movements.map(row => ({
				...row,
				balanceAfter: Number(row.balanceAfter),
				quantity: Number(row.quantity),
			})),
		).toMatchObject([{ balanceAfter: 6, quantity: -4, type: "consumption", unitId: unit.id, userId }]);
		expect(await run(tx => InventoryLifecycle.release(tx, order.id))).toEqual(new Map());
		expect(await balance(milk.id)).toMatchObject({ quantity: 6, reserved: 0 });
		expect(await statuses(order.id)).toEqual(["consumed"]);
	});

	test("orders with the same products in opposite order never block each other", async () => {
		const counted = [await menu(1000), await menu(1000)];
		const recipes = [await menu(), await menu()];
		const items = [await item(), await item()];
		for (const [index, { product }] of recipes.entries()) {
			await move(items[index]!.id, "entry", 1000, 10);
			await service.putProductRecipe(company.id, product.id, {
				ingredients: [{ inventoryItemId: items[index]!.id, quantity: 1 }],
				optionDeltas: [],
			});
		}
		const customer = await create.customer(company);
		for (const [menus, legacyStock] of [
			[counted, 1000],
			[recipes, null],
		] as const) {
			const orders = await Promise.all(
				Array.from({ length: 12 }, async (_, index) => {
					const lines = index % 2 ? menus : [...menus].reverse();
					const order = await create.order(
						{ customer, unit },
						{ items: lines.map(({ product }) => ({ product })) },
					);
					const input = lines.map(({ product, unitProductId }) => ({
						legacyStock,
						options: [],
						orderItemId: order.items.find(row => row.productId === product.id)!.id,
						productId: product.id,
						quantity: 1,
						unitProductId,
					}));
					return { id: order.id, input };
				}),
			);
			await Promise.all(
				orders.map(({ id, input }) => run(tx => InventoryLifecycle.reserve(tx, id, unit.id, input))),
			);
			await Promise.all(orders.map(({ id }) => run(tx => InventoryLifecycle.release(tx, id))));
			await Promise.all(orders.map(({ id }) => run(tx => InventoryLifecycle.restore(tx, id, unit.id))));
			await Promise.all(orders.map(({ id }) => run(tx => InventoryLifecycle.consume(tx, id))));
		}
		expect(await Promise.all(counted.map(stockOf))).toEqual([988, 988]);
		for (const { id } of items) expect(await balance(id)).toMatchObject({ quantity: 988, reserved: 0 });
	}, 30_000);

	test("reservations without an order item move the stock but carry no cost", async () => {
		const { milk, order } = await reservedMilk();
		await prisma.inventoryReservation.updateMany({
			data: { orderItemId: null },
			where: { orderId: order.id },
		});
		expect(await run(tx => InventoryLifecycle.release(tx, order.id))).toEqual(new Map());
		expect(await balance(milk.id)).toMatchObject({ reserved: 0 });
		expect(await run(tx => InventoryLifecycle.restore(tx, order.id, unit.id))).toEqual(new Map());
		expect(await balance(milk.id)).toMatchObject({ reserved: 4 });
	});
});
