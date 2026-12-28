import { describe, expect, it } from "bun:test";
import { deriveApiUrlFromOrigin, resolveRuntimeConfig } from "./runtime-config";

describe("deriveApiUrlFromOrigin", () => {
	it("prefixes non-loopback http/https hostnames with api.", () => {
		expect(deriveApiUrlFromOrigin("https://delivery.zerograusorvetesac.com")).toBe(
			"https://api.delivery.zerograusorvetesac.com",
		);
		expect(deriveApiUrlFromOrigin("https://api.example.com")).toBe("https://api.example.com");
	});

	it("returns undefined for loopback, non-http, or empty origins", () => {
		expect(deriveApiUrlFromOrigin("http://localhost:5173")).toBeUndefined();
		expect(deriveApiUrlFromOrigin("http://127.0.0.1:5173")).toBeUndefined();
		expect(deriveApiUrlFromOrigin("tauri://localhost")).toBeUndefined();
		expect(deriveApiUrlFromOrigin("")).toBeUndefined();
	});
});

describe("resolveRuntimeConfig", () => {
	it("prefers /config.js runtime values over baked branding and VITE_* env", () => {
		const config = resolveRuntimeConfig(
			{
				apiUrl: "https://api.runtime.example/",
				cdnUrl: "https://cdn.runtime.example/",
				companySlug: "runtime-co",
				siteUrl: "https://app.runtime.example/",
			},
			{
				apiUrl: "https://api.baked.example",
				companySlug: "baked-co",
				siteUrl: "https://app.baked.example",
			},
			{
				VITE_API_URL: "https://api.env.example",
				VITE_APP_URL: "https://app.env.example",
				VITE_CDN_URL: "https://cdn.env.example",
				VITE_COMPANY_SLUG: "env-co",
			},
			"https://origin.example",
		);

		expect(config).toEqual({
			apiUrl: "https://api.runtime.example",
			cdnUrl: "https://cdn.runtime.example",
			companySlug: "runtime-co",
			siteUrl: "https://app.runtime.example",
		});
	});

	it("falls back to baked branding, then VITE_* env, then window origin", () => {
		const fromEnv = resolveRuntimeConfig(
			{},
			{ apiUrl: "", companySlug: "", siteUrl: "" },
			{
				VITE_API_URL: "https://api.env.example/",
				VITE_CDN_URL: "https://cdn.env.example/",
				VITE_COMPANY_SLUG: "env-co",
			},
			"https://origin.example/",
		);

		expect(fromEnv).toEqual({
			apiUrl: "https://api.env.example",
			cdnUrl: "https://cdn.env.example",
			companySlug: "env-co",
			siteUrl: "https://origin.example",
		});
	});

	it("derives apiUrl from window origin when config.js, branding, and VITE_* are empty", () => {
		const fromOrigin = resolveRuntimeConfig(
			{},
			{ apiUrl: "", companySlug: "", siteUrl: "" },
			{},
			"https://delivery.zerograusorvetesac.com/",
		);

		expect(fromOrigin).toEqual({
			apiUrl: "https://api.delivery.zerograusorvetesac.com",
			cdnUrl: undefined,
			companySlug: undefined,
			siteUrl: "https://delivery.zerograusorvetesac.com",
		});
	});
});
