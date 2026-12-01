import { afterEach, describe, expect, it, mock } from "bun:test";
import type { PrismaInstance } from "@/shared/infra/sql";
import { SuggestNeighborhoodZipCode } from "./SuggestNeighborhoodZipCode";

const originalFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = originalFetch;
});

function makeUseCase(unit: { city: string; state: string } | null) {
	return new SuggestNeighborhoodZipCode({
		unit: { findFirst: async () => unit },
	} as unknown as PrismaInstance);
}

function mockViaCep(payload: unknown, ok = true) {
	globalThis.fetch = mock(async () => ({ json: async () => payload, ok })) as unknown as typeof fetch;
}

describe("SuggestNeighborhoodZipCode", () => {
	it("returns the CEP of a street whose neighborhood matches the name", async () => {
		mockViaCep([
			{ bairro: "Centro", cep: "69900-100" },
			{ bairro: "Jardim América", cep: "69900-200" },
		]);
		expect(await makeUseCase({ city: "Rio Branco", state: "AC" }).execute("c1", "JARDIM AMERICA")).toEqual({
			zipCode: "69900200",
		});
	});

	it("returns null when no result belongs to that neighborhood", async () => {
		mockViaCep([{ bairro: "Centro", cep: "69900-100" }]);
		expect((await makeUseCase({ city: "Rio Branco", state: "AC" }).execute("c1", "Tucumã")).zipCode).toBeNull();
	});

	it("returns null without a company city or when the lookup fails", async () => {
		expect((await makeUseCase(null).execute("c1", "Tucumã")).zipCode).toBeNull();
		globalThis.fetch = mock(async () => {
			throw new Error("down");
		}) as unknown as typeof fetch;
		expect((await makeUseCase({ city: "Rio Branco", state: "AC" }).execute("c1", "Tucumã")).zipCode).toBeNull();
	});
});
