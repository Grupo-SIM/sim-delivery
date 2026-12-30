import { describe, expect, it } from "bun:test";
import { PaymentProviderError } from "@/shared/infra/paymentProviderError";
import type { PrismaInstance } from "@/shared/infra/sql";
import { setFeeModeSource } from "../companyFeeMode";
import { listEffectiveFees } from "../effectiveFees";
import { PlatformFees } from "./PlatformFees";

describe("platform fee inheritance", () => {
	it("applies global values, company overrides and company deactivation", async () => {
		setFeeModeSource({
			companyFees: async () => ({ costs: [], disabledLanes: [], lanes: [], mode: "BOTH", version: "1" }),
		});
		const prisma = {
			platformFee: {
				findMany: async () => [
					{
						active: true,
						applicationScope: "product",
						companyOverrides: [
							{ active: true, companyId: "company", fixedOverride: null, percentageOverride: 350 },
						],
						displayMode: "checkout_only",
						fixedValue: 100,
						id: "overridden",
						name: "Serviço",
						percentageValue: 200,
					},
					{
						active: true,
						applicationScope: "order",
						companyOverrides: [
							{ active: false, companyId: "company", fixedOverride: null, percentageOverride: null },
						],
						displayMode: "checkout_only",
						fixedValue: 100,
						id: "disabled",
						name: "Operação",
						percentageValue: 0,
					},
				],
			},
		} as unknown as PrismaInstance;

		expect(await listEffectiveFees(prisma, "company")).toEqual([
			expect.objectContaining({ fixedValue: 100, id: "overridden", percentageValue: 350 }),
		]);
	});

	it("restores inheritance by deleting only the company override", async () => {
		let receivedWhere: unknown;
		const prisma = {
			companyFeeOverride: {
				deleteMany: async ({ where }: { where: unknown }) => {
					receivedWhere = where;
					return { count: 1 };
				},
			},
		} as unknown as PrismaInstance;

		const pushed: string[] = [];
		const sync = { push: async (id: string) => void pushed.push(id), resyncAffected: async () => [] };
		await new PlatformFees(prisma, sync as never).resetCompany("fee", "company");
		expect(receivedWhere).toEqual({ companyId: "company", feeId: "fee" });
		expect(pushed).toEqual(["company"]);
	});

	it("soft-deletes a global fee without removing historical rows", async () => {
		let data: Record<string, unknown> | undefined;
		const prisma = {
			platformFee: {
				updateMany: async (input: { data: Record<string, unknown> }) => {
					data = input.data;
					return { count: 1 };
				},
			},
		} as unknown as PrismaInstance;

		const resynced: string[] = [];
		const sync = {
			push: async () => undefined,
			resyncAffected: async (id: string) => void resynced.push(id),
		};
		await new PlatformFees(prisma, sync as never).remove("fee");
		expect(resynced).toEqual(["fee"]);
		expect(data?.active).toBe(false);
		expect(data?.deletedAt).toBeInstanceOf(Date);
	});
});

describe("fee mode gate on surcharges", () => {
	const fee = {
		active: true,
		applicationScope: "product",
		companyOverrides: [],
		createdAt: new Date(),
		deletedAt: null,
		displayMode: "checkout_only",
		fixedValue: 0,
		id: "fee",
		name: "Taxa",
		percentageValue: 400,
	};
	const prisma = { platformFee: { findMany: async () => [fee] } } as unknown as PrismaInstance;
	const useMode = (mode: "ADDITIVE_ONLY" | "BOTH" | "SIMINTPAY_ONLY") =>
		setFeeModeSource({
			companyFees: async () => ({ costs: [], disabledLanes: [], lanes: [], mode, version: "1" }),
		});

	it("drops surcharges only when SimIntPay dictates SIMINTPAY_ONLY", async () => {
		useMode("SIMINTPAY_ONLY");
		expect(await listEffectiveFees(prisma, "company")).toEqual([]);
		for (const mode of ["ADDITIVE_ONLY", "BOTH"] as const) {
			useMode(mode);
			expect(await listEffectiveFees(prisma, "company")).toHaveLength(1);
		}
	});

	it("caches the mode and treats a company unknown to SimIntPay as buyer-fees-only", async () => {
		let calls = 0;
		setFeeModeSource({
			companyFees: async () => (
				calls++, { costs: [], disabledLanes: [], lanes: [], mode: "SIMINTPAY_ONLY", version: "1" }
			),
		});
		await listEffectiveFees(prisma, "cached");
		await listEffectiveFees(prisma, "cached");
		expect(calls).toBe(1);
		setFeeModeSource({
			companyFees: async () => {
				throw new PaymentProviderError("Simpay", "not found", 404);
			},
		});
		expect(await listEffectiveFees(prisma, "unknown")).toHaveLength(1);
	});

	it("fails instead of guessing the mode when SimIntPay is unavailable", async () => {
		setFeeModeSource({
			companyFees: async () => {
				throw new PaymentProviderError("Simpay", "down", 503);
			},
		});
		await expect(listEffectiveFees(prisma, "company")).rejects.toThrow("down");
	});
});

describe("fee name conflicts", () => {
	const sync = { push: async () => undefined, resyncAffected: async () => [] };
	const conflict = { code: "P2002" };

	it("maps a duplicate name on create and update to PLATFORM_FEE_NAME_TAKEN and rethrows others", async () => {
		const create = {
			platformFee: {
				create: async () => {
					throw conflict;
				},
			},
		} as unknown as PrismaInstance;
		await expect(
			new PlatformFees(create, sync as never).create({
				applicationScope: "order",
				displayMode: "checkout_only",
				name: "Taxa",
				percentageValue: 100,
			}),
		).rejects.toThrow("PLATFORM_FEE_NAME_TAKEN");

		const update = {
			platformFee: {
				findFirst: async () => ({
					active: true,
					applicationScope: "order",
					displayMode: "checkout_only",
					fixedValue: 0,
					id: "fee",
					name: "Taxa",
					percentageValue: 100,
				}),
				update: async () => {
					throw conflict;
				},
			},
		} as unknown as PrismaInstance;
		await expect(new PlatformFees(update, sync as never).update("fee", { name: "Outra" })).rejects.toThrow(
			"PLATFORM_FEE_NAME_TAKEN",
		);

		const broken = {
			platformFee: {
				create: async () => {
					throw new Error("database down");
				},
				findFirst: async () => ({
					active: true,
					applicationScope: "order",
					displayMode: "checkout_only",
					fixedValue: 0,
					id: "fee",
					name: "Taxa",
					percentageValue: 100,
				}),
				update: async () => {
					throw new Error("database down");
				},
			},
		} as unknown as PrismaInstance;
		await expect(
			new PlatformFees(broken, sync as never).create({
				applicationScope: "order",
				displayMode: "checkout_only",
				name: "Taxa",
				percentageValue: 100,
			}),
		).rejects.toThrow("database down");
		await expect(new PlatformFees(broken, sync as never).update("fee", { name: "Outra" })).rejects.toThrow(
			"database down",
		);
	});
});
