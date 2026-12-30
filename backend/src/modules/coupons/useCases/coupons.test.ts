import { describe, expect, it } from "bun:test";
import type { PrismaInstance } from "@/shared/infra/sql";
import { CreateCoupon } from "./CreateCoupon";
import { DeleteCoupon } from "./DeleteCoupon";
import { ListCoupons } from "./ListCoupons";
import { UpdateCoupon } from "./UpdateCoupon";
import { ValidateCoupon } from "./ValidateCoupon";

const baseCompany = { id: "cmp_1", slug: "demo" };

function makePrisma(
	opts: {
		company?: typeof baseCompany | null;
		coupon?: Record<string, unknown> | null;
		associations?: {
			categories: { categoryId: string }[];
			categoriesOverridden: boolean;
			product: { categories: { categoryId: string }[] };
			productId: string;
		}[];
		usedByCustomer?: number;
	} = {},
) {
	const { associations = [], company = baseCompany, coupon = null, usedByCustomer = 0 } = opts;

	return {
		prisma: {
			company: {
				findUnique: async ({ where }: { where: { slug?: string } }) =>
					company?.slug === where.slug ? company : null,
			},
			coupon: {
				findUnique: async ({ where }: { where: { companyId_code: { companyId: string; code: string } } }) => {
					if (!coupon) return null;
					const {
						companyId_code: { companyId, code },
					} = where;
					return (coupon as any).companyId === companyId && (coupon as any).code === code ? coupon : null;
				},
			},
			order: {
				count: async () => usedByCustomer,
			},
			unitProduct: {
				findMany: async () => associations,
			},
		} as unknown as PrismaInstance,
	};
}

const baseBody = { code: "SAVE10", orderSubtotal: 5000, slug: "demo", unitId: "unit_1" };

const baseCoupon = {
	active: true,
	categoryIds: [],
	code: "SAVE10",
	companyId: "cmp_1",
	expiresAt: null,
	id: "cpn_1",
	maxUses: null,
	maxUsesPerCustomer: null,
	minOrderCents: 0,
	productIds: [],
	type: "percent",
	unitId: null,
	usedCount: 0,
	value: 10,
};

describe("ValidateCoupon", () => {
	it("throws COMPANY_NOT_FOUND for unknown slug", async () => {
		const { prisma } = makePrisma({ company: null });
		await expect(new ValidateCoupon(prisma).execute(baseBody)).rejects.toThrow("COMPANY_NOT_FOUND");
	});

	it("throws COUPON_NOT_FOUND for unknown code", async () => {
		const { prisma } = makePrisma({ coupon: null });
		await expect(new ValidateCoupon(prisma).execute(baseBody)).rejects.toThrow("COUPON_NOT_FOUND");
	});

	it("throws COUPON_NOT_FOUND when coupon is scoped to different unit", async () => {
		const { prisma } = makePrisma({ coupon: { ...baseCoupon, unitId: "unit_other" } });
		await expect(new ValidateCoupon(prisma).execute(baseBody)).rejects.toThrow("COUPON_NOT_FOUND");
	});

	it("throws COUPON_EXPIRED when expiresAt is in the past", async () => {
		const past = new Date(Date.now() - 1000);
		const { prisma } = makePrisma({ coupon: { ...baseCoupon, expiresAt: past } });
		await expect(new ValidateCoupon(prisma).execute(baseBody)).rejects.toThrow("COUPON_EXPIRED");
	});

	it("throws COUPON_EXHAUSTED when maxUses reached", async () => {
		const { prisma } = makePrisma({ coupon: { ...baseCoupon, maxUses: 5, usedCount: 5 } });
		await expect(new ValidateCoupon(prisma).execute(baseBody)).rejects.toThrow("COUPON_EXHAUSTED");
	});

	it("throws ORDER_TOO_SMALL when subtotal < minOrderCents", async () => {
		const { prisma } = makePrisma({ coupon: { ...baseCoupon, minOrderCents: 10000 } });
		await expect(new ValidateCoupon(prisma).execute(baseBody)).rejects.toThrow("ORDER_TOO_SMALL");
	});

	it("computes percent discount correctly", async () => {
		const { prisma } = makePrisma({ coupon: baseCoupon });
		const result = await new ValidateCoupon(prisma).execute(baseBody);
		expect(result).toMatchObject({ discountCents: 500, type: "percent", value: 10 });
	});

	it("computes fixed discount correctly", async () => {
		const { prisma } = makePrisma({ coupon: { ...baseCoupon, type: "fixed", value: 1000 } });
		const result = await new ValidateCoupon(prisma).execute(baseBody);
		expect(result).toMatchObject({ discountCents: 1000, type: "fixed", value: 1000 });
	});

	it("caps fixed discount at orderSubtotal", async () => {
		const { prisma } = makePrisma({ coupon: { ...baseCoupon, type: "fixed", value: 9999 } });
		const result = await new ValidateCoupon(prisma).execute({ ...baseBody, orderSubtotal: 1000 });
		expect(result.discountCents).toBe(1000);
	});

	it("accepts code case-insensitively", async () => {
		const { prisma } = makePrisma({ coupon: baseCoupon });
		const result = await new ValidateCoupon(prisma).execute({ ...baseBody, code: "save10" });
		expect(result.discountCents).toBe(500);
	});

	it("refuses a customer who already reached the per-customer limit", async () => {
		const coupon = { ...baseCoupon, maxUsesPerCustomer: 2 };
		const atLimit = makePrisma({ coupon, usedByCustomer: 1 });
		expect(
			await new ValidateCoupon(atLimit.prisma).execute({ ...baseBody, customerId: "cus_1" }),
		).toMatchObject({ couponId: coupon.id });
		const spent = makePrisma({ coupon, usedByCustomer: 2 });
		await expect(
			new ValidateCoupon(spent.prisma).execute({ ...baseBody, customerId: "cus_1" }),
		).rejects.toThrow("COUPON_EXHAUSTED");
	});

	it("checks product and effective category scope with the unit's overrides", async () => {
		const scoped = { ...baseCoupon, productIds: ["prod_1"] };
		const association = {
			categories: [],
			categoriesOverridden: false,
			product: { categories: [] },
			productId: "prod_1",
		};
		const body = { ...baseBody, items: [{ unitProductId: "up_1" }] };
		const allowed = makePrisma({ associations: [association], coupon: scoped });
		expect(await new ValidateCoupon(allowed.prisma).execute(body)).toMatchObject({ couponId: scoped.id });
		const other = makePrisma({
			associations: [{ ...association, productId: "prod_2" }],
			coupon: scoped,
		});
		await expect(new ValidateCoupon(other.prisma).execute(body)).rejects.toThrow("COUPON_OUT_OF_SCOPE");
		await expect(new ValidateCoupon(allowed.prisma).execute(baseBody)).rejects.toThrow("COUPON_OUT_OF_SCOPE");

		const byCategory = { ...baseCoupon, categoryIds: ["cat_1"] };
		const inherited = makePrisma({
			associations: [
				{
					...association,
					categoriesOverridden: false,
					product: { categories: [{ categoryId: "cat_1" }] },
				},
			],
			coupon: byCategory,
		});
		expect(await new ValidateCoupon(inherited.prisma).execute(body)).toMatchObject({
			couponId: byCategory.id,
		});
		const replaced = makePrisma({
			associations: [
				{
					...association,
					categories: [{ categoryId: "cat_2" }],
					categoriesOverridden: true,
					product: { categories: [{ categoryId: "cat_1" }] },
				},
			],
			coupon: byCategory,
		});
		await expect(new ValidateCoupon(replaced.prisma).execute(body)).rejects.toThrow("COUPON_OUT_OF_SCOPE");
	});
});

describe("coupon administration", () => {
	it("requires a company scope to create, list, update, or delete", async () => {
		const { prisma } = makePrisma();
		const data = { code: "SAVE10", type: "percent" as const, value: 10 };

		await expect(new CreateCoupon(prisma).execute(null, data)).rejects.toThrow("NO_COMPANY");
		await expect(new ListCoupons(prisma).execute(null)).rejects.toThrow("NO_COMPANY");
		await expect(new UpdateCoupon(prisma).execute(null, "coupon_1", data)).rejects.toThrow("NO_COMPANY");
		await expect(new DeleteCoupon(prisma).execute(null, "coupon_1")).rejects.toThrow("NO_COMPANY");
	});

	it("lists coupons only inside current company", async () => {
		let companyId: string | undefined;
		const prisma = {
			coupon: {
				findMany: async ({ where }: { where: { companyId: string } }) => {
					companyId = where.companyId;
					return [];
				},
			},
		} as unknown as PrismaInstance;

		await new ListCoupons(prisma).execute("cmp_1");
		expect(companyId).toBe("cmp_1");
	});
});

describe("ListCoupons", () => {
	it("orders paused coupons last", async () => {
		const capture: { orderBy?: unknown } = {};
		const coupons = [
			{ ...baseCoupon, active: true, createdAt: new Date("2026-01-01"), id: "cpn_1" },
			{ ...baseCoupon, active: false, id: "cpn_2" },
		];
		const prisma = {
			coupon: {
				findMany: async ({ orderBy }: { orderBy?: unknown }) => {
					capture.orderBy = orderBy;
					return coupons;
				},
			},
		} as unknown as PrismaInstance;

		await new ListCoupons(prisma).execute("cmp_1");

		expect(capture.orderBy).toEqual([{ active: "desc" }, { createdAt: "desc" }]);
	});
});
