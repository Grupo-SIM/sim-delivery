import { describe, expect, it, mock, spyOn } from "bun:test";
import type { PrismaInstance } from "@/shared/infra/sql";
import { CreateCompany } from "./CreateCompany";

interface CompanyRow {
	id: string;
	name: string;
	slug: string;
	createdAt: Date;
	updatedAt: Date;
}

function fakePrisma(
	seed: CompanyRow[] = [],
	create?: (data: { name: string; slug: string }) => Promise<unknown>,
) {
	const rows = [...seed];
	return {
		prisma: {
			company: {
				create: async ({ data }: { data: { name: string; slug: string } }) => {
					if (create) return create(data);
					const row: CompanyRow = {
						createdAt: new Date(),
						id: `cmp_${rows.length + 1}`,
						name: data.name,
						slug: data.slug,
						updatedAt: new Date(),
					};
					rows.push(row);
					return row;
				},
				findUnique: async ({ where }: { where: { slug: string } }) =>
					rows.find(row => row.slug === where.slug) ?? null,
			},
			user: { findFirst: async () => null },
		} as unknown as PrismaInstance,
		rows,
	};
}

describe("CreateCompany", () => {
	it("creates a company with a fresh slug", async () => {
		const { prisma, rows } = fakePrisma();
		const company = await new CreateCompany(prisma, {
			provisionPlatform: async () => ({ id: "platform", status: "PENDING_OWNER" }),
		}).execute({ name: "Bliss Cookie", slug: "bliss-cookie" });

		expect(company.slug).toBe("bliss-cookie");
		expect(rows).toHaveLength(1);
	});

	it("rejects a duplicate slug with SLUG_TAKEN", async () => {
		const { prisma } = fakePrisma([
			{
				createdAt: new Date(),
				id: "cmp_1",
				name: "Existing",
				slug: "taken",
				updatedAt: new Date(),
			},
		]);

		await expect(
			new CreateCompany(prisma, {
				provisionPlatform: async () => ({ id: "platform", status: "PENDING_OWNER" }),
			}).execute({ name: "New", slug: "taken" }),
		).rejects.toThrow("SLUG_TAKEN");
	});

	it("maps a package name conflict to PACKAGE_NAME_TAKEN and rethrows other failures", async () => {
		const simpay = { provisionPlatform: async () => ({ id: "platform", status: "PENDING_OWNER" as const }) };
		const conflict = fakePrisma([], async () => {
			throw { code: "P2002", meta: { target: ["packageName"] } };
		});
		await expect(
			new CreateCompany(conflict.prisma, simpay).execute({ name: "Nova", packageName: "com.x", slug: "x" }),
		).rejects.toThrow("PACKAGE_NAME_TAKEN");
		const broken = fakePrisma([], async () => {
			throw new Error("database down");
		});
		await expect(
			new CreateCompany(broken.prisma, simpay).execute({ name: "Nova", slug: "y" }),
		).rejects.toThrow("database down");
	});
});

describe("platform reservation", () => {
	it("reserves before any owner exists and resumes after provider failure", async () => {
		const { prisma, rows } = fakePrisma();
		const simpay = {
			provisionPlatform: mock(async () => ({ id: "platform", status: "PENDING_OWNER" as const })),
		};
		simpay.provisionPlatform.mockRejectedValueOnce(new Error("Provider unavailable"));
		const service = new CreateCompany(prisma, simpay);
		const input = { name: "Shop", slug: "shop" };
		await expect(service.execute(input)).rejects.toThrow("WITHDRAWAL_PROVIDER_ERROR");
		expect(rows).toHaveLength(1);
		expect(await service.execute(input)).toMatchObject(rows[0]);
		expect(rows).toHaveLength(1);
		expect(simpay.provisionPlatform).toHaveBeenCalledTimes(2);
		expect(simpay.provisionPlatform).toHaveBeenLastCalledWith(
			{ externalMerchantId: "cmp_1", integrationKey: "sim-delivery_shop" },
			"Shop",
		);
	});
	it("does not retry a duplicate company after its first owner exists", async () => {
		const { prisma } = fakePrisma([
			{ createdAt: new Date(), id: "company", name: "Shop", slug: "shop", updatedAt: new Date() },
		]);
		spyOn(prisma.user, "findFirst").mockResolvedValue({ id: "owner" } as never);
		const simpay = {
			provisionPlatform: mock(async () => ({ id: "platform", status: "PENDING_OWNER" as const })),
		};
		await expect(new CreateCompany(prisma, simpay).execute({ name: "Shop", slug: "shop" })).rejects.toThrow(
			"SLUG_TAKEN",
		);
		expect(simpay.provisionPlatform).not.toHaveBeenCalled();
	});
});
