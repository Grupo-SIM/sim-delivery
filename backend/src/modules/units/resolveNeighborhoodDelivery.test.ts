import { describe, expect, it } from "bun:test";
import type { PrismaInstance } from "@/shared/infra/sql";
import { resolveNeighborhoodDelivery } from "./resolveNeighborhoodDelivery";

const rows = [
	{ etaMinutes: 25, fee: 700, neighborhood: { name: "Jardim América", zipCode: "69900001" } },
	{ etaMinutes: 40, fee: 1200, neighborhood: { name: "Resid. Jurua", zipCode: "69900002" } },
];
const prisma = { unitNeighborhood: { findMany: async () => rows } } as unknown as PrismaInstance;

describe("resolveNeighborhoodDelivery", () => {
	it("matches the neighborhood ignoring accents, case and punctuation", async () => {
		expect(await resolveNeighborhoodDelivery(prisma, "u1", { neighborhood: "JARDIM AMERICA" })).toEqual({
			etaMinutes: 25,
			fee: 700,
			name: "Jardim América",
		});
		expect(await resolveNeighborhoodDelivery(prisma, "u1", { neighborhood: "Resid.  Jurua" })).toMatchObject({
			fee: 1200,
		});
	});

	it("falls back to the base CEP when the name does not match", async () => {
		expect(
			await resolveNeighborhoodDelivery(prisma, "u1", { neighborhood: "Outro", zipCode: "69900002" }),
		).toMatchObject({ fee: 1200 });
		expect(
			await resolveNeighborhoodDelivery(prisma, "u1", { neighborhood: null, zipCode: "69900-001" }),
		).toMatchObject({ fee: 700 });
	});

	it("returns null when the unit does not serve the neighborhood", async () => {
		expect(await resolveNeighborhoodDelivery(prisma, "u1", { neighborhood: "Centro", zipCode: "69999999" })).toBeNull();
	});
});
