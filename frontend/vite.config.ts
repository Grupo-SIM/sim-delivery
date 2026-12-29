import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import svgr from "vite-plugin-svgr";
import "dotenv/config";
import {
	BANNER_IMAGE_SIZES,
	BANNER_IMAGE_WIDTHS,
	PRODUCT_IMAGE_SIZES,
	PRODUCT_IMAGE_WIDTHS,
} from "./src/lib/early-images";
import { earlyPreload } from "./src/lib/early-preload";

const host = process.env.TAURI_DEV_HOST;
// CD injects the version being published as APP_VERSION; package.json only records it after the release.
const appVersion =
	process.env.APP_VERSION?.trim() ||
	(JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version;

// Top-level route segments that are never unit slugs: real routes, plus the storefront pages that sit beside `$unitId`.
const reservedPaths = [
	...new Set(
		[".", "_storefront"]
			.flatMap(dir => readdirSync(join("src/routes", dir), { withFileTypes: true }))
			.map(entry => entry.name.replace(/\.tsx?$/, ""))
			.filter(
				name => !name.startsWith("$") && !name.startsWith("_") && name !== "components" && name !== "index",
			),
	),
];

/** Inlines the generated branding stylesheet when present (Tauri builds), or drops the link in generic web builds. */
const inlineBrandingCss = (): Plugin => ({
	name: "inline-branding-css",
	transformIndexHtml: {
		handler: html => {
			const file = join("public", "branding.css");
			return html.replace(/<link[^>]*href="\/branding\.css"[^>]*>/, () =>
				existsSync(file) ? `<style>${readFileSync(file, "utf8")}</style>` : "",
			);
		},
		order: "pre",
	},
});

/**
 * Icon files only exist in branded (Tauri) builds. In the shared web image their links would return the SPA page,
 * so they fall back to the neutral icon until the live branding sets the company's own (use-branding-head).
 */
const neutralIcons = (): Plugin => ({
	name: "neutral-icons",
	transformIndexHtml: {
		handler: html =>
			html
				.replace(/<link[^>]*href="\/favicon\.png"[^>]*>/, link =>
					existsSync(join("public", "favicon.png"))
						? link
						: '<link rel="icon" type="image/svg+xml" href="/favicon.svg" />',
				)
				.replace(/<link[^>]*href="\/apple-touch-icon\.png"[^>]*>/, link =>
					existsSync(join("public", "apple-touch-icon.png")) ? link : "",
				),
		order: "pre",
	},
});

const cdnUrl = process.env.VITE_CDN_URL?.replace(/\/+$/, "");

/**
 * Loads `/config.js` first, then inlines the early branding/units/menu fetch and banner/product photo preloads
 * at the top of `<head>` so they start before the JS bundle executes.
 */
const earlyProductPreload = (): Plugin => ({
	name: "early-product-preload",
	transformIndexHtml: () => [
		{ attrs: { src: "/config.js" }, injectTo: "head-prepend" as const, tag: "script" },
		...(cdnUrl
			? [{ attrs: { href: cdnUrl, rel: "preconnect" }, injectTo: "head-prepend" as const, tag: "link" }]
			: []),
		{
			children: `(${earlyPreload.toString()})(${JSON.stringify({
				apiUrl: process.env.VITE_API_URL || "",
				banner: { sizes: BANNER_IMAGE_SIZES, widths: BANNER_IMAGE_WIDTHS },
				cdnUrl,
				companySlug: process.env.VITE_COMPANY_SLUG || "",
				product: { sizes: PRODUCT_IMAGE_SIZES, widths: PRODUCT_IMAGE_WIDTHS },
				reservedPaths,
			}).replaceAll("<", "\\u003c")})`,
			injectTo: "head-prepend",
			tag: "script",
		},
	],
});

export default defineConfig({
	build: {
		minify: process.env.TAURI_ENV_DEBUG ? false : "esbuild",
		rolldownOptions: {
			output: {
				// Stable vendor chunks: cached across deploys and fetched in parallel with the entry.
				codeSplitting: {
					groups: [
						{
							name: "vendor-react",
							priority: 40,
							test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/,
						},
						{ name: "vendor-tanstack", priority: 30, test: /node_modules[\\/]@tanstack[\\/]/ },
						{
							name: "vendor-i18n",
							priority: 20,
							test: /node_modules[\\/](?:i18next|i18next-browser-languagedetector|react-i18next)[\\/]/,
						},
						{
							name: "vendor-ui",
							priority: 10,
							test: /node_modules[\\/](?:@radix-ui|@floating-ui|react-remove-scroll|aria-hidden)[\\/]/,
						},
					],
				},
			},
		},
		sourcemap: !!process.env.TAURI_ENV_DEBUG,
		target: "es2022",
	},
	clearScreen: false,
	define: { __APP_VERSION__: JSON.stringify(appVersion) },
	envPrefix: ["VITE_", "TAURI_"],
	plugins: [
		tanstackRouter({ autoCodeSplitting: true, routeFileIgnorePattern: "^components$" }),
		react(),
		svgr(),
		inlineBrandingCss(),
		neutralIcons(),
		earlyProductPreload(),
	],
	resolve: {
		tsconfigPaths: true,
	},
	server: {
		allowedHosts: [process.env.VITE_APP_URL || ""]
			.filter(Boolean)
			.map(each => each.replace(/(^https?:\/\/|\/$)/, "")),
		hmr: host
			? {
					host,
					port: 5174,
					protocol: "ws",
				}
			: undefined,
		host: host || false,
		port: 5173,
		strictPort: true,
		watch: {
			ignored: ["**/src-tauri/**"],
		},
	},
});
