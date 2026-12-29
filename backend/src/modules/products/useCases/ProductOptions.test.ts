import { describe, expect, it } from "bun:test";
import type { PrismaInstance } from "@/shared/infra/sql";
import { ProductOptions } from "./ProductOptions";

function prismaWith(companyId = "cmp_1") {
	const groups = [{ allowRepeatSelection: false, id: "group_1", maxSelect: 1, productId: "product_1" }];
	const deleted: string[] = [];
	return {
		deleted,
		prisma: {
			option: {
				create: async ({ data }: { data: object }) => ({ id: "option_1", ...data }),
				delete: async ({ where }: { where: { id: string } }) => {
					deleted.push(where.id);
				},
				findFirst: async ({ where }: { where: { groupId: string; id: string } }) =>
					where.groupId === "group_1" && where.id === "option_1" ? { id: "option_1" } : null,
				update: async ({ data, where }: { data: object; where: { id: string } }) => ({
					id: where.id,
					...data,
				}),
			},
			optionGroup: {
				create: async ({ data }: { data: object }) => ({ id: "group_2", ...data }),
				delete: async ({ where }: { where: { id: string } }) => {
					deleted.push(where.id);
				},
				findFirst: async ({ where }: { where: { id: string; productId: string } }) =>
					groups.find(group => group.id === where.id && group.productId === where.productId) ?? null,
				findMany: async () => [],
				update: async ({ data, where }: { data: object; where: { id: string } }) => ({
					id: where.id,
					...data,
				}),
			},
			product: {
				findFirst: async ({ where }: { where: { companyId?: string; id: string } }) =>
					where.id === "product_1" && (!where.companyId || where.companyId === companyId)
						? { companyId, id: "product_1" }
						: null,
			},
		} as unknown as PrismaInstance,
	};
}

describe("ProductOptions", () => {
	it("scopes group writes to the product tenant", async () => {
		const { prisma } = prismaWith();
		await expect(
			new ProductOptions(prisma).createGroup("cmp_2", "product_1", {
				maxSelect: 1,
				name: "Sabor",
				priceRule: "sum",
			}),
		).rejects.toThrow("PRODUCT_NOT_FOUND");
	});

	it("accepts an unlimited (null) maxSelect on creation", async () => {
		const { prisma } = prismaWith();
		const group = await new ProductOptions(prisma).createGroup("cmp_1", "product_1", {
			maxSelect: null,
			name: "Adicionais",
			priceRule: "sum",
		});
		expect(group).toMatchObject({ maxSelect: null });
	});

	it("cascades option deletion through its owned group", async () => {
		const { deleted, prisma } = prismaWith();
		await new ProductOptions(prisma).deleteOption("cmp_1", "product_1", "group_1", "option_1");
		expect(deleted).toEqual(["option_1"]);
	});

	it("saves groups without an interactive transaction", async () => {
		const calls: Array<{ action: string; data?: unknown }> = [];
		const prisma = {
			$transaction: (operations: Promise<unknown>[]) => Promise.all(operations),
			optionGroup: {
				create: async ({ data }: { data: object }) => {
					calls.push({ action: "create", data });
					return { id: "created_group" };
				},
				deleteMany: async ({ where }: { where: object }) => {
					calls.push({ action: "deleteMany", data: where });
					return { count: 0 };
				},
				findMany: async ({ include }: { include?: object }) => {
					if (include) return [];
					return [];
				},
				update: async ({ data }: { data: object }) => {
					calls.push({ action: "update", data });
					return { id: "group_1" };
				},
			},
			product: {
				findFirst: async () => ({ id: "product_1" }),
			},
		} as unknown as PrismaInstance;

		await new ProductOptions(prisma).save("cmp_1", "product_1", {
			groups: [
				{
					allowRepeatSelection: false,
					maxSelect: null,
					name: "Adicionais",
					options: [{ name: "Queijo", priceDeltaCents: 200 }],
					priceRule: "sum",
				},
			],
		});

		expect(calls).toEqual([
			{
				action: "create",
				data: {
					allowRepeatSelection: false,
					maxSelect: null,
					name: "Adicionais",
					options: {
						createMany: {
							data: [
								{
									available: undefined,
									description: undefined,
									imageUrl: undefined,
									maxPerItem: undefined,
									name: "Queijo",
									priceDeltaCents: 200,
									sortOrder: undefined,
								},
							],
						},
					},
					priceRule: "sum",
					productId: "product_1",
				},
			},
		]);
	});

	it("copies a group with its options from another product of the same company", async () => {
		let created: { data: Record<string, unknown> } | undefined;
		let sourceWhere: unknown;
		const source = {
			allowRepeatSelection: true,
			id: "src_group",
			maxSelect: 3,
			name: "Adicionais",
			options: [
				{
					available: true,
					description: "Cremoso",
					imageUrl: null,
					maxPerItem: 2,
					name: "Leite ninho",
					priceDeltaCents: 300,
					sortOrder: 0,
				},
			],
			priceRule: "sum",
			required: false,
		};
		const prisma = {
			optionGroup: {
				create: async (args: { data: Record<string, unknown> }) => {
					created = args;
					return { id: "new_group" };
				},
				findFirst: async ({ where }: { where: { id?: string; productId?: string } }) => {
					if (where.productId) return { sortOrder: 4 };
					sourceWhere = where;
					return source;
				},
			},
			product: { findFirst: async () => ({ companyId: "cmp_1", id: "product_1" }) },
		} as unknown as PrismaInstance;

		await new ProductOptions(prisma).copyGroup("cmp_1", "product_1", {
			sourceGroupId: "src_group",
			sourceProductId: "product_2",
		});

		expect(sourceWhere).toEqual({ id: "src_group", product: { companyId: "cmp_1", id: "product_2" } });
		expect(created?.data).toMatchObject({
			allowRepeatSelection: true,
			maxSelect: 3,
			name: "Adicionais",
			productId: "product_1",
			sortOrder: 5,
		});
		expect(created?.data.options).toEqual({
			createMany: {
				data: [
					{
						available: true,
						description: "Cremoso",
						imageUrl: null,
						maxPerItem: 2,
						name: "Leite ninho",
						priceDeltaCents: 300,
						sortOrder: 0,
					},
				],
			},
		});
	});

	it("rejects copying a group from a product outside the company", async () => {
		const prisma = {
			optionGroup: { findFirst: async () => null },
			product: { findFirst: async () => ({ companyId: "cmp_1", id: "product_1" }) },
		} as unknown as PrismaInstance;
		await expect(
			new ProductOptions(prisma).copyGroup("cmp_1", "product_1", {
				sourceGroupId: "x",
				sourceProductId: "other",
			}),
		).rejects.toThrow("INVALID_OPTION_GROUP");
	});
});
