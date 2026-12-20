import { describe, expect, it } from "bun:test";
import type { PrismaInstance } from "@/shared/infra/sql";
import { resolveNeighborhoodDelivery } from "./resolveNeighborhoodDelivery";

const rows = [
	{ etaMaxMinutes: 25, etaMinMinutes: 25, fee: 700, neighborhood: { name: "Jardim América", zipCode: "69900001" } },
	{ etaMaxMinutes: 40, etaMinMinutes: 40, fee: 1200, neighborhood: { name: "Resid. Jurua", zipCode: "69900002" } },
];
const prisma = { unitNeighborhood: { findMany: async () => rows } } as unknown as PrismaInstance;
const unit = { deliveryFee: 900, id: "u1", neighborhoodDeliveryExclusive: false };
const exclusiveUnit = { ...unit, neighborhoodDeliveryExclusive: true };

describe("resolveNeighborhoodDelivery", () => {
	it("matches the neighborhood ignoring accents, case and punctuation", async () => {
		expect(await resolveNeighborhoodDelivery(prisma, unit, { neighborhood: "JARDIM AMERICA" })).toEqual({
			delivery: { etaMaxMinutes: 25, etaMinMinutes: 25, fee: 700, name: "Jardim América" },
			status: "served",
		});
		expect(await resolveNeighborhoodDelivery(prisma, unit, { neighborhood: "Resid.  Jurua" })).toMatchObject({
			delivery: { fee: 1200 },
		});
	});

	it("falls back to the base CEP when the name does not match", async () => {
		expect(
			await resolveNeighborhoodDelivery(prisma, unit, { neighborhood: "Outro", zipCode: "69900002" }),
		).toMatchObject({ delivery: { fee: 1200 } });
		expect(
			await resolveNeighborhoodDelivery(prisma, unit, { neighborhood: null, zipCode: "69900-001" }),
		).toMatchObject({ delivery: { fee: 700 } });
	});

	it("reports unmatched when an inclusion unit does not serve the neighborhood", async () => {
		expect(await resolveNeighborhoodDelivery(prisma, unit, { neighborhood: "Centro", zipCode: "69999999" })).toEqual({
			status: "unmatched",
		});
	});

	describe("exclusion mode", () => {
		it("refuses an excluded neighborhood by name or base CEP", async () => {
			expect(await resolveNeighborhoodDelivery(prisma, exclusiveUnit, { neighborhood: "jardim america" })).toEqual({
				status: "excluded",
			});
			expect(
				await resolveNeighborhoodDelivery(prisma, exclusiveUnit, { neighborhood: "Outro", zipCode: "69900002" }),
			).toEqual({ status: "excluded" });
		});

		it("serves every other neighborhood at the unit flat fee", async () => {
			expect(
				await resolveNeighborhoodDelivery(prisma, exclusiveUnit, { neighborhood: "Centro", zipCode: "69999999" }),
			).toEqual({ delivery: { etaMaxMinutes: null, etaMinMinutes: null, fee: 900, name: null }, status: "served" });
			expect(await resolveNeighborhoodDelivery(prisma, exclusiveUnit, {})).toMatchObject({ status: "served" });
		});
	});
});
