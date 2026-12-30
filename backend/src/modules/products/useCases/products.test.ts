import { describe, expect, it } from "bun:test";
import type { PrismaInstance } from "@/shared/infra/sql";
import { CreateProduct } from "./CreateProduct";
import { DeleteProduct } from "./DeleteProduct";
import { ListProducts } from "./ListProducts";
import { UpdateProduct } from "./UpdateProduct";
import { UpdateProductAvailability, UpdateProductsAvailability } from "./UpdateProductAvailability";

function prismaWith(
	products: Array<{ id: string; companyId: string; [key: string]: unknown }>,
	createError?: unknown,
) {
	const created: unknown[] = [];
	const deleted: string[] = [];
	const productCategory = {
		createMany: async () => ({ count: 0 }),
		deleteMany: async () => ({ count: 0 }),
	};
	const productTag = {
		createMany: async () => ({ count: 0 }),
		deleteMany: async () => ({ count: 0 }),
	};
	const updatedData = new Map<string, object>();
	const units = [{ companyId: "cmp_1", id: "unit_1" }];
	const product = {
		create: async ({ data }: { data: unknown }) => {
			if (createError) throw createError;
			created.push(data);
			return { id: "new", ...(data as object) };
		},
		delete: async ({ where }: { where: { id: string } }) => {
			deleted.push(where.id);
			return {};
		},
		findFirst: async ({ where }: { where: { companyId?: string; id: string } }) =>
			products.find(
				item => (where.companyId ? item.companyId === where.companyId : true) && item.id === where.id,
			) ?? null,
		findMany: async ({ where }: { where: { companyId?: string } }) =>
			where.companyId ? products.filter(item => item.companyId === where.companyId) : products,
		findUniqueOrThrow: async ({ where }: { where: { id: string } }) => ({
			...(products.find(item => item.id === where.id) ?? { companyId: "cmp_1" }),
			...(updatedData.get(where.id) ?? {}),
			categories: [],
			id: where.id,
			tags: [],
		}),
		update: async ({ data, where }: { data: object; where: { id: string } }) => {
			updatedData.set(where.id, data);
			return { id: where.id, ...data };
		},
	};
	return {
		created,
		deleted,
		prisma: {
			$transaction: async (callback: (transaction: object) => unknown) =>
				callback({ product, productCategory, productTag }),
			product,
			productCategory,
			productTag,
			unit: {
				count: async ({ where }: { where: { companyId: string; id: { in: string[] } } }) =>
					units.filter(unit => unit.companyId === where.companyId && where.id.in.includes(unit.id)).length,
				findMany: async ({ where }: { where: { companyId: string } }) =>
					units.filter(unit => unit.companyId === where.companyId).map(({ id }) => ({ id })),
			},
		} as unknown as PrismaInstance,
	};
}

describe("products use-cases", () => {
	it("CreateProduct requires a company", async () => {
		const { prisma } = prismaWith([]);
		await expect(
			new CreateProduct(prisma).execute(null, {
				basePriceCents: 1200,
				imageUrl: "https://x.test/a.png",
				title: "A",
			}),
		).rejects.toThrow("NO_COMPANY");
	});

	it("CreateProduct attaches the companyId", async () => {
		const { created, prisma } = prismaWith([]);
		await new CreateProduct(prisma).execute("cmp_1", {
			basePriceCents: 1200,
			cashbackPercentOverride: 5,
			description: "Warm",
			imageUrl: "https://x.test/a.png",
			title: "Cheese bread",
		});
		expect(created[0]).toMatchObject({
			basePriceCents: 1200,
			companyId: "cmp_1",
			slug: "cheese-bread",
			title: "Cheese bread",
			unitProducts: { create: [{ unitId: "unit_1" }] },
		});
	});

	it("CreateProduct allows a product without an image", async () => {
		const { created, prisma } = prismaWith([]);
		await new CreateProduct(prisma).execute("cmp_1", {
			basePriceCents: 1200,
			title: "Cheese bread",
		});
		expect(created[0]).toMatchObject({ companyId: "cmp_1", title: "Cheese bread" });
		expect(created[0]).not.toHaveProperty("imageUrl");
	});

	it("CreateProduct defaults the base price to zero when omitted", async () => {
		const { created, prisma } = prismaWith([]);
		await new CreateProduct(prisma).execute("cmp_1", { title: "Composed" });
		expect(created[0]).toMatchObject({ basePriceCents: 0, title: "Composed" });
	});

	it("CreateProduct maps a duplicate slug to PRODUCT_ALREADY_EXISTS", async () => {
		const { prisma } = prismaWith([], { code: "P2002" });

		await expect(new CreateProduct(prisma).execute("cmp_1", { title: "Cheese bread" })).rejects.toThrow(
			"PRODUCT_ALREADY_EXISTS",
		);
	});

	it("ListProducts lists across companies without a company and scopes otherwise", async () => {
		const { prisma } = prismaWith([{ companyId: "cmp_1", id: "prod1" }]);
		expect(await new ListProducts(prisma).execute(null)).toHaveLength(1);
		expect(await new ListProducts(prisma).execute("cmp_1")).toHaveLength(1);
	});

	it("ListProducts returns ordered option group previews", async () => {
		const { prisma } = prismaWith([
			{
				_count: { optionGroups: 2 },
				categories: [],
				companyId: "cmp_1",
				id: "prod1",
				optionGroups: [
					{ _count: { options: 3 }, id: "group_1", name: "Sabores" },
					{ _count: { options: 1 }, id: "group_2", name: "Tamanho" },
				],
				tags: [],
			},
		]);

		const [product] = await new ListProducts(prisma).execute("cmp_1");

		expect(product).toMatchObject({
			optionGroupCount: 2,
			optionGroups: [
				{ id: "group_1", name: "Sabores", optionCount: 3 },
				{ id: "group_2", name: "Tamanho", optionCount: 1 },
			],
		});
	});

	it("UpdateProduct rejects a product from another company", async () => {
		const { prisma } = prismaWith([{ companyId: "cmp_1", id: "prod1" }]);
		await expect(new UpdateProduct(prisma).execute("cmp_2", "prod1", { title: "X" })).rejects.toThrow(
			"PRODUCT_NOT_FOUND",
		);
	});

	it("UpdateProduct allows superAdmin (null company) to update a product from any company", async () => {
		const { prisma } = prismaWith([{ companyId: "cmp_1", id: "prod1" }]);
		const product = await new UpdateProduct(prisma).execute(null, "prod1", { title: "X" });
		expect(product).toMatchObject({ id: "prod1", title: "X" });
	});

	it("UpdateProductAvailability only changes associations in permitted units", async () => {
		const calls: unknown[] = [];
		const prisma = {
			unitProduct: {
				updateMany: async (args: unknown) => {
					calls.push(args);
					return { count: 1 };
				},
			},
		} as unknown as PrismaInstance;

		const result = await new UpdateProductAvailability(prisma).execute(
			"cmp_1",
			"prod_1",
			{ available: false },
			["unit_1"],
		);

		expect(result).toEqual({ updatedCount: 1 });
		expect(calls).toEqual([
			{
				data: { available: false },
				where: { productId: "prod_1", unit: { companyId: "cmp_1", id: { in: ["unit_1"] } } },
			},
		]);
	});

	it("UpdateProductAvailability only changes the selected unit", async () => {
		const calls: unknown[] = [];
		const prisma = {
			unitProduct: {
				updateMany: async (args: unknown) => {
					calls.push(args);
					return { count: 1 };
				},
			},
		} as unknown as PrismaInstance;

		await new UpdateProductAvailability(prisma).execute("cmp_1", "prod_1", { available: false }, ["unit_2"]);

		expect(calls).toEqual([
			{
				data: { available: false },
				where: { productId: "prod_1", unit: { companyId: "cmp_1", id: { in: ["unit_2"] } } },
			},
		]);
	});

	it("UpdateProductsAvailability scopes a category update to permitted units", async () => {
		const calls: unknown[] = [];
		const prisma = {
			unitProduct: {
				updateMany: async (args: unknown) => {
					calls.push(args);
					return { count: 2 };
				},
			},
		} as unknown as PrismaInstance;

		const result = await new UpdateProductsAvailability(prisma).execute(
			"cmp_1",
			{ available: false, categoryId: "cat_1" },
			["unit_1"],
		);

		expect(result).toEqual({ updatedCount: 2 });
		expect(calls).toEqual([
			{
				data: { available: false },
				where: {
					AND: [
						{
							OR: [
								{
									categories: { some: { categoryId: "cat_1" } },
									categoriesOverridden: true,
								},
								{
									categoriesOverridden: false,
									product: { categories: { some: { categoryId: "cat_1" } } },
								},
							],
						},
					],
					product: { companyId: "cmp_1" },
					unit: { companyId: "cmp_1", id: { in: ["unit_1"] } },
				},
			},
		]);
	});

	it("UpdateProductsAvailability only changes the selected unit", async () => {
		const calls: unknown[] = [];
		const prisma = {
			unitProduct: {
				updateMany: async (args: unknown) => {
					calls.push(args);
					return { count: 2 };
				},
			},
		} as unknown as PrismaInstance;

		await new UpdateProductsAvailability(prisma).execute("cmp_1", { available: false, tagId: "tag_1" }, [
			"unit_2",
		]);

		expect(calls).toEqual([
			{
				data: { available: false },
				where: {
					AND: [
						{
							OR: [
								{
									tags: { some: { tagId: "tag_1" } },
									tagsOverridden: true,
								},
								{
									product: { tags: { some: { tagId: "tag_1" } } },
									tagsOverridden: false,
								},
							],
						},
					],
					product: { companyId: "cmp_1" },
					unit: { companyId: "cmp_1", id: { in: ["unit_2"] } },
				},
			},
		]);
	});

	it("DeleteProduct removes a product of the same company", async () => {
		const { deleted, prisma } = prismaWith([{ companyId: "cmp_1", id: "prod1" }]);
		await new DeleteProduct(prisma).execute("cmp_1", "prod1");
		expect(deleted).toEqual(["prod1"]);
	});

	it("DeleteProduct allows superAdmin (null company) to delete a product from any company", async () => {
		const { deleted, prisma } = prismaWith([{ companyId: "cmp_1", id: "prod1" }]);
		await new DeleteProduct(prisma).execute(null, "prod1");
		expect(deleted).toEqual(["prod1"]);
	});
});
