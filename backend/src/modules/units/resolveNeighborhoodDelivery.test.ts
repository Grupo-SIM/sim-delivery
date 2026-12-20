import { describe, expect, it } from "bun:test";
import type { PrismaInstance } from "@/shared/infra/sql";
import { resolveNeighborhoodDelivery, withDefaultEta } from "./resolveNeighborhoodDelivery";

const rows = [
	{
		etaMaxMinutes: 30,
		etaMinMinutes: 20,
		excluded: false,
		fee: 700,
		neighborhood: { name: "Jardim América", zipCode: "69900001" },
	},
	{
		etaMaxMinutes: null,
		etaMinMinutes: null,
		excluded: false,
		fee: 1200,
		neighborhood: { name: "Resid. Jurua", zipCode: "69900002" },
	},
	{
		etaMaxMinutes: null,
		etaMinMinutes: null,
		excluded: true,
		fee: 0,
		neighborhood: { name: "Zona Rural", zipCode: "69900003" },
	},
];
const prisma = { unitNeighborhood: { findMany: async () => rows } } as unknown as PrismaInstance;
const unit = { deliveryEtaMaxMinutes: 60, deliveryEtaMinMinutes: 45, id: "u1" };

describe("resolveNeighborhoodDelivery", () => {
	it("matches the neighborhood ignoring accents, case and punctuation", async () => {
		expect(await resolveNeighborhoodDelivery(prisma, unit, { neighborhood: "JARDIM AMERICA" })).toEqual({
			delivery: { etaMaxMinutes: 30, etaMinMinutes: 20, fee: 700, name: "Jardim América" },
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

	it("uses the unit default time when the neighborhood has none", async () => {
		expect(await resolveNeighborhoodDelivery(prisma, unit, { neighborhood: "Resid Jurua" })).toMatchObject({
			delivery: { etaMaxMinutes: 60, etaMinMinutes: 45 },
		});
	});

	it("refuses an excluded neighborhood by name or base CEP", async () => {
		expect(await resolveNeighborhoodDelivery(prisma, unit, { neighborhood: "zona rural" })).toEqual({
			status: "excluded",
		});
		expect(
			await resolveNeighborhoodDelivery(prisma, unit, { neighborhood: "Outro", zipCode: "69900003" }),
		).toEqual({ status: "excluded" });
	});

	it("reports unmatched for a neighborhood without a row, so the caller applies the flat fee", async () => {
		expect(await resolveNeighborhoodDelivery(prisma, unit, { neighborhood: "Centro", zipCode: "69999999" })).toEqual({
			status: "unmatched",
		});
		expect(await resolveNeighborhoodDelivery(prisma, unit, {})).toEqual({ status: "unmatched" });
	});
});

describe("withDefaultEta", () => {
	it("keeps a time that has at least one bound and fills only an empty one", () => {
		expect(withDefaultEta({ etaMaxMinutes: null, etaMinMinutes: 20 }, unit)).toEqual({
			etaMaxMinutes: null,
			etaMinMinutes: 20,
		});
		expect(withDefaultEta({ etaMaxMinutes: null, etaMinMinutes: null }, unit)).toEqual({
			etaMaxMinutes: 60,
			etaMinMinutes: 45,
		});
	});
});
