import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { takeEarlyResponse } from "./early-fetch";

const loadVariant = (id: string) => import(`./variant?${id}`) as Promise<typeof import("./variant")>;

describe("discoverCompanySlug", () => {
	it("exposes the company served by the API when none is configured", async () => {
		const variant = await loadVariant("discovered");
		if (variant.slug) return;
		await variant.discoverCompanySlug(async () => "zero-grau");
		expect(variant.slug).toBe("zero-grau");

		await variant.discoverCompanySlug(async () => "other");
		expect(variant.slug).toBe("zero-grau");
	});

	it("does not block the app when the API fails", async () => {
		const log = spyOn(console, "error").mockImplementation(() => undefined);
		const variant = await loadVariant("failed");
		await variant.discoverCompanySlug(() => Promise.reject(new Error("offline")));
		log.mockRestore();
	});
});

describe("takeEarlyResponse", () => {
	const scope = globalThis as unknown as { window?: unknown };
	const previous = scope.window;
	afterEach(() => {
		scope.window = previous;
	});

	it("reuses, once, a request started before the slug was known", () => {
		const pending = Promise.resolve(undefined);
		scope.window = { __earlyFetch: new Map([["https://api.test/public/units", pending]]) };
		expect(takeEarlyResponse("https://api.test/public/units?slug=zero-grau")).toBe(pending);
		expect(takeEarlyResponse("https://api.test/public/units?slug=zero-grau")).toBeUndefined();
	});

	it("does not reuse it for requests with other parameters", () => {
		scope.window = { __earlyFetch: new Map([["https://api.test/public/units", Promise.resolve(undefined)]]) };
		expect(takeEarlyResponse("https://api.test/public/units?slug=zero-grau&page=2")).toBeUndefined();
	});
});
