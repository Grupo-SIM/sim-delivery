import { beforeEach, describe, expect, it } from "bun:test";
import { setFeeModeSource } from "@/modules/platformFees/companyFeeMode";
import type { PrismaInstance } from "@/shared/infra/sql";
import { ListPublicMenu } from "./ListPublicMenu";

interface Assoc {
	available: boolean;
	cashbackPercentOverride: number | null;
	categories: { category: { id: string; name: string; position: number } }[];
	categoriesOverridden: boolean;
	tags: { tag: { color: string; id: string; name: string } }[];
	tagsOverridden: boolean;
	featuredRank: number | null;
	id: string;
	priceCentsOverride: number | null;
	product: {
		basePriceCents: number;
		cashbackPercentOverride: number | null;
		description: string;
		id: string;
		imageUrl: string;
		categories: { category: { id: string; name: string; position: number } }[];
		tags: { tag: { color: string; id: string; name: string } }[];
		optionGroups: {
			allowRepeatSelection: boolean;
			id: string;
			maxSelect: number | null;
			required: boolean;
			name: string;
			options: {
				description: string;
				id: string;
				imageUrl: string | null;
				maxPerItem: number | null;
				name: string;
				popularity: number;
				priceDeltaCents: number;
			}[];
			priceRule: string;
			sortOrder: number;
		}[];
		popularity: number;
		slug: string;
		title: string;
	};
	unitId: string;
	excludedOptionIds?: string[];
	additionalOptions?: {
		available: boolean;
		description: string;
		groupId: string;
		id: string;
		imageUrl: string | null;
		maxPerItem: number | null;
		name: string;
		priceDeltaCents: number;
		sortOrder: number;
	}[];
}

interface MenuData {
	balances?: { inventoryItemId: string; quantity: number; reservedQuantity?: number }[];
	baseRecipes?: { inventoryItemId: string; productId: string; quantity: number }[];
	localDeltas?: { inventoryItemId: string; localOptionId: string; quantityDelta: number }[];
	optionDeltas?: { inventoryItemId: string; optionId: string; quantityDelta: number }[];
}

function prismaWith(
	unit: { id: string; loyaltyEnabled?: boolean; slug: string } | null,
	associations: Assoc[] = [],
	data: MenuData = {},
) {
	return {
		company: {
			findUnique: async ({ where }: { where: { slug: string } }) =>
				where.slug === "demo" ? { id: "c1", loyaltyEnabled: true } : null,
		},
		localOptionRecipeIngredient: { findMany: async () => data.localDeltas ?? [] },
		optionRecipeIngredient: { findMany: async () => data.optionDeltas ?? [] },
		productRecipeIngredient: { findMany: async () => data.baseRecipes ?? [] },
		productReview: {
			groupBy: async () => [],
		},
		unit: {
			findFirst: async ({ where }: { where: { active: boolean; companyId: string; slug: string } }) =>
				unit && where.active && where.companyId === "c1" && unit.slug === where.slug
					? { loyaltyEnabled: true, ...unit }
					: null,
		},
		unitInventoryBalance: {
			findMany: async () =>
				(data.balances ?? []).map(balance => ({
					inventoryItemId: balance.inventoryItemId,
					quantity: balance.quantity,
					reservedQuantity: balance.reservedQuantity ?? 0,
				})),
		},
		unitProduct: {
			findMany: async ({ where }: { where: { available: boolean; unitId: string } }) =>
				associations.filter(a => a.unitId === where.unitId && a.available === where.available),
		},
		unitProductExcludedOption: {
			findMany: async ({ where }: { where: { unitProductId: { in: string[] } } }) =>
				associations
					.flatMap(association =>
						(association.excludedOptionIds ?? []).map(optionId => ({
							optionId,
							unitProductId: association.id,
						})),
					)
					.filter(exclusion => where.unitProductId.in.includes(exclusion.unitProductId)),
		},
	} as unknown as PrismaInstance;
}

const product = (id: string, over: Partial<Assoc["product"]> = {}): Assoc["product"] => ({
	basePriceCents: 1000,
	cashbackPercentOverride: null,
	categories: [],
	description: "",
	id,
	imageUrl: "https://x/img.jpg",
	optionGroups: [],
	popularity: 0,
	slug: id,
	tags: [],
	title: id,
	...over,
});

describe("ListPublicMenu", () => {
	beforeEach(() =>
		setFeeModeSource({
			companyFees: async () => ({
				costs: [],
				disabledLanes: [],
				lanes: [],
				mode: "ADDITIVE_ONLY",
				version: "1",
			}),
		}),
	);

	it("returns [] for a missing unit", async () => {
		const prisma = prismaWith(null);
		expect(await new ListPublicMenu(prisma).execute("demo", "nope")).toEqual([]);
	});

	it("hides cashback when the unit has loyalty disabled", async () => {
		const prisma = prismaWith({ id: "u1", loyaltyEnabled: false, slug: "ipês" }, [
			{
				available: true,
				cashbackPercentOverride: 7,
				categories: [],
				categoriesOverridden: true,
				featuredRank: null,
				id: "up1",
				priceCentsOverride: null,
				product: product("p1"),
				tags: [],
				tagsOverridden: true,
				unitId: "u1",
			},
		]);
		const sections = await new ListPublicMenu(prisma).execute("demo", "ipês");
		expect(sections.flatMap(section => section.items).every(item => item.cashbackPercent === null)).toBe(
			true,
		);
	});

	it("resolves per-unit price/cashback overrides, base otherwise", async () => {
		const prisma = prismaWith({ id: "u1", slug: "ipês" }, [
			{
				available: true,
				cashbackPercentOverride: 7,
				categories: [{ category: { id: "cat1", name: "Salgados", position: 0 } }],
				categoriesOverridden: true,
				featuredRank: null,
				id: "up1",
				priceCentsOverride: 1500,
				product: product("p1", { cashbackPercentOverride: 3 }),
				tags: [],
				tagsOverridden: true,
				unitId: "u1",
			},
			{
				available: true,
				cashbackPercentOverride: null,
				categories: [{ category: { id: "cat1", name: "Salgados", position: 0 } }],
				categoriesOverridden: true,
				featuredRank: null,
				id: "up2",
				priceCentsOverride: null,
				product: product("p2", { basePriceCents: 800, cashbackPercentOverride: 2 }),
				tags: [],
				tagsOverridden: true,
				unitId: "u1",
			},
		]);
		const result = await new ListPublicMenu(prisma).execute("demo", "ipês");
		expect(result).toHaveLength(1);
		expect(result[0].items).toEqual([
			expect.objectContaining({ cashbackPercent: 7, id: "up1", priceCents: 1500 }),
			expect.objectContaining({ cashbackPercent: 2, id: "up2", priceCents: 800 }),
		]);
	});

	it("orders sections by category position with the loose group last", async () => {
		const prisma = prismaWith({ id: "u1", slug: "ipês" }, [
			{
				available: true,
				cashbackPercentOverride: null,
				categories: [],
				categoriesOverridden: true,
				featuredRank: null,
				id: "up-loose",
				priceCentsOverride: null,
				product: product("loose"),
				tags: [],
				tagsOverridden: true,
				unitId: "u1",
			},
			{
				available: true,
				cashbackPercentOverride: null,
				categories: [{ category: { id: "cat2", name: "Bebidas", position: 1 } }],
				categoriesOverridden: true,
				featuredRank: null,
				id: "up-b",
				priceCentsOverride: null,
				product: product("b"),
				tags: [],
				tagsOverridden: true,
				unitId: "u1",
			},
			{
				available: true,
				cashbackPercentOverride: null,
				categories: [{ category: { id: "cat1", name: "Salgados", position: 0 } }],
				categoriesOverridden: true,
				featuredRank: null,
				id: "up-s",
				priceCentsOverride: null,
				product: product("s"),
				tags: [],
				tagsOverridden: true,
				unitId: "u1",
			},
		]);
		const result = await new ListPublicMenu(prisma).execute("demo", "ipês");
		expect(result.map(s => s.categoryName)).toEqual(["Salgados", "Bebidas", null]);
	});

	it("computes fromPriceCents as base + min required option deltas", async () => {
		const optionGroup = (required: boolean, options: { priceDeltaCents: number }[]) => ({
			allowRepeatSelection: false,
			id: "g1",
			maxSelect: 1,
			name: "Sabor",
			options: options.map((o, i) => ({
				description: "",
				id: `o${i}`,
				imageUrl: null,
				maxPerItem: null,
				name: `opt${i}`,
				popularity: 0,
				priceDeltaCents: o.priceDeltaCents,
			})),
			priceRule: "highest",
			required,
			sortOrder: 0,
		});

		const prisma = prismaWith({ id: "u1", slug: "ipês" }, [
			{
				available: true,
				cashbackPercentOverride: null,
				categories: [],
				categoriesOverridden: true,
				featuredRank: null,
				id: "up1",
				priceCentsOverride: null,
				product: product("p1", {
					basePriceCents: 4800,
					optionGroups: [optionGroup(true, [{ priceDeltaCents: 200 }, { priceDeltaCents: 800 }])],
				}),
				tags: [],
				tagsOverridden: true,
				unitId: "u1",
			},
			{
				available: true,
				cashbackPercentOverride: null,
				categories: [],
				categoriesOverridden: true,
				featuredRank: 1,
				id: "up2",
				priceCentsOverride: null,
				product: product("p2", { optionGroups: [] }),
				tags: [],
				tagsOverridden: true,
				unitId: "u1",
			},
		]);
		const result = await new ListPublicMenu(prisma).execute("demo", "ipês");
		const items = result[0].items;
		// p1: 4800 + cheapest required group delta (200) = 5000
		expect(items.find(i => i.id === "up1")).toMatchObject({ fromPriceCents: 5000, priceCents: 4800 });
		// p2: no required groups, fromPriceCents == priceCents
		expect(items.find(i => i.id === "up2")).toMatchObject({ featuredRank: 1, fromPriceCents: 1000 });
		// optionGroups are mapped correctly
		expect(items.find(i => i.id === "up1")?.optionGroups).toHaveLength(1);
	});

	it("hides excluded options and omits products with impossible required groups", async () => {
		const group = (id: string, required: boolean, options: { id: string; priceDeltaCents: number }[]) => ({
			allowRepeatSelection: false,
			id,
			maxSelect: 1,
			name: id,
			options: options.map(option => ({
				description: "",
				imageUrl: null,
				maxPerItem: 1,
				name: option.id,
				popularity: 0,
				...option,
			})),
			priceRule: "sum",
			required,
			sortOrder: 0,
		});
		const prisma = prismaWith({ id: "u1", slug: "ipês" }, [
			{
				available: true,
				cashbackPercentOverride: null,
				categories: [],
				categoriesOverridden: true,
				excludedOptionIds: ["hidden"],
				featuredRank: null,
				id: "up-visible",
				priceCentsOverride: null,
				product: product("visible", {
					optionGroups: [
						group("g", true, [
							{ id: "shown", priceDeltaCents: 100 },
							{ id: "hidden", priceDeltaCents: 200 },
						]),
					],
				}),
				tags: [],
				tagsOverridden: true,
				unitId: "u1",
			},
			{
				available: true,
				cashbackPercentOverride: null,
				categories: [],
				categoriesOverridden: true,
				excludedOptionIds: ["only"],
				featuredRank: null,
				id: "up-hidden",
				priceCentsOverride: null,
				product: product("hidden", {
					optionGroups: [group("g2", true, [{ id: "only", priceDeltaCents: 100 }])],
				}),
				tags: [],
				tagsOverridden: true,
				unitId: "u1",
			},
		]);
		const items = (await new ListPublicMenu(prisma).execute("demo", "ipês")).flatMap(
			section => section.items,
		);
		expect(items.map(item => item.id)).toEqual(["up-visible"]);
		expect(items[0]?.optionGroups[0]?.options.map(option => option.id)).toEqual(["shown"]);
		expect(items[0]?.fromPriceCents).toBe(1100);
	});

	it("hides an option whose recipe leaves too few ingredients, keeping the others", async () => {
		const group = {
			allowRepeatSelection: false,
			id: "g",
			maxSelect: 1,
			name: "Extras",
			options: ["extra", "less", "plain"].map((id, sortOrder) => ({
				description: "",
				id,
				imageUrl: null,
				maxPerItem: null,
				name: id,
				popularity: 0,
				priceDeltaCents: 100,
				sortOrder,
			})),
			priceRule: "sum",
			required: true,
			sortOrder: 0,
		};
		const prisma = prismaWith(
			{ id: "u1", slug: "ipês" },
			[
				{
					additionalOptions: [
						{
							available: true,
							description: "",
							groupId: "g",
							id: "local",
							imageUrl: null,
							maxPerItem: null,
							name: "Local",
							priceDeltaCents: 100,
							sortOrder: 9,
						},
					],
					available: true,
					cashbackPercentOverride: null,
					categories: [],
					categoriesOverridden: true,
					featuredRank: null,
					id: "up1",
					priceCentsOverride: null,
					product: product("p1", { optionGroups: [group] }),
					tags: [],
					tagsOverridden: true,
					unitId: "u1",
				},
			],
			{
				balances: [{ inventoryItemId: "cheese", quantity: 5 }],
				baseRecipes: [{ inventoryItemId: "cheese", productId: "p1", quantity: 5 }],
				localDeltas: [{ inventoryItemId: "cheese", localOptionId: "local", quantityDelta: 2 }],
				optionDeltas: [
					{ inventoryItemId: "cheese", optionId: "extra", quantityDelta: 2 },
					{ inventoryItemId: "cheese", optionId: "less", quantityDelta: -1 },
				],
			},
		);
		const items = (await new ListPublicMenu(prisma).execute("demo", "ipês")).flatMap(
			section => section.items,
		);
		expect(items).toHaveLength(1);
		expect(items[0]?.optionGroups[0]?.options.map(option => option.id)).toEqual(["less", "plain"]);
	});
});
