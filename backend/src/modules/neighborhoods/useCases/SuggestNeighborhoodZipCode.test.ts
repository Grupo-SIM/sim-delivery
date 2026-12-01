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

/** Routes each request by URL substring; unmatched hosts fail like an outage. */
function mockHosts(routes: Record<string, unknown>) {
	globalThis.fetch = mock(async (input: string | URL | Request) => {
		const url = String(input);
		const key = Object.keys(routes).find(route => url.includes(route));
		if (!key) throw new Error(`unexpected request ${url}`);
		return { json: async () => routes[key], ok: true };
	}) as unknown as typeof fetch;
}

const suburb = (postcode: string) => [{ address: { postcode }, category: "place", type: "suburb" }];

describe("SuggestNeighborhoodZipCode", () => {
	const rioBranco = { city: "Rio Branco", state: "AC" };

	it("uses the Nominatim postcode when ViaCEP confirms the neighborhood", async () => {
		mockHosts({
			"nominatim.openstreetmap.org": suburb("69918-558"),
			"viacep.com.br/ws/69918558": { bairro: "Jardim América", cep: "69918-558" },
		});
		expect(await makeUseCase(rioBranco).execute("c1", "Jardim America")).toEqual({ zipCode: "69918558" });
	});

	it("accepts a ViaCEP neighborhood that only adds a prefix", async () => {
		mockHosts({
			"nominatim.openstreetmap.org": suburb("69919775"),
			"viacep.com.br/ws/69919775": { bairro: "Conjunto Tucumã" },
		});
		expect(await makeUseCase(rioBranco).execute("c1", "Tucumã")).toEqual({ zipCode: "69919775" });
	});

	it("rejects a postcode whose ViaCEP neighborhood differs and falls back to the street search", async () => {
		mockHosts({
			"nominatim.openstreetmap.org": suburb("69918046"),
			"viacep.com.br/ws/69918046": { bairro: "Abraão Alab" },
			"viacep.com.br/ws/AC": [{ bairro: "Ivete Vargas", cep: "69918-100" }],
		});
		expect(await makeUseCase(rioBranco).execute("c1", "Ivete Vargas")).toEqual({ zipCode: "69918100" });
	});

	it("returns null when nothing is confirmed, there is no company city, or lookups fail", async () => {
		mockHosts({
			"nominatim.openstreetmap.org": suburb("69900310"),
			"viacep.com.br/ws/69900310": { erro: "true" },
			"viacep.com.br/ws/AC": [{ bairro: "Centro", cep: "69900-100" }],
		});
		expect((await makeUseCase(rioBranco).execute("c1", "Habitasa")).zipCode).toBeNull();
		expect((await makeUseCase(null).execute("c1", "Habitasa")).zipCode).toBeNull();

		globalThis.fetch = mock(async () => {
			throw new Error("down");
		}) as unknown as typeof fetch;
		expect((await makeUseCase(rioBranco).execute("c1", "Habitasa")).zipCode).toBeNull();
	});
});
