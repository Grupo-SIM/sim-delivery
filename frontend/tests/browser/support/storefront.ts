import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { test as base, expect, type Page, type Route } from "@playwright/test";

export const dist = join(import.meta.dirname, "../../../dist");

export interface Company {
	address: string;
	color: string;
	domain: string;
	font: string;
	name: string;
	product: string;
	slug: string;
	unit: string;
}

export const companies: Company[] = [
	{
		address: "Rua das Palmeiras",
		color: "#7c3aed",
		domain: "pedidos.aurora.test",
		font: "Lora",
		name: "Padaria Aurora",
		product: "Bolo de rolo",
		slug: "padaria-aurora",
		unit: "Aurora Centro",
	},
	{
		address: "Avenida do Porto",
		color: "#ea580c",
		domain: "loja.brisa.test",
		font: "Oswald",
		name: "Sucos Brisa",
		product: "Suco de caju",
		slug: "sucos-brisa",
		unit: "Brisa Praia",
	},
];

const palette = (primary: string) => ({
	accent: primary,
	accentForeground: "#ffffff",
	background: "#ffffff",
	border: "#dddddd",
	card: "#ffffff",
	cardForeground: "#111111",
	destructive: "#cc0000",
	foreground: "#111111",
	input: "#dddddd",
	muted: "#eeeeee",
	mutedForeground: "#555555",
	popover: "#ffffff",
	popoverForeground: "#111111",
	primary,
	primaryForeground: "#ffffff",
	ring: primary,
	secondary: "#eeeeee",
	secondaryForeground: "#111111",
	success: "#008800",
	surfaceSunken: "#f5f5f5",
	warning: "#aa7700",
});

const logo = (company: Company) => `https://cdn.${company.domain}/logo.svg`;
const createdAt = "2026-01-01T12:00:00.000Z";

/** Answers of the API of one company; anything missing here is reported as an unexpected request. */
function apiResponses(company: Company): Record<string, unknown> {
	const colors = palette(company.color);
	const unit = {
		addressLine: "Rua Um",
		bannerLinks: [],
		bannerUrls: [],
		city: "Recife",
		deliveryFee: 500,
		deliveryMethods: ["delivery", "pickup"],
		facebookUrl: null,
		fees: [],
		hours: [],
		id: `unit-${company.slug}`,
		imageUrl: null,
		instagramUrl: null,
		isOpenNow: true,
		loyaltyEnabled: false,
		metaPixelId: null,
		minOrderCents: 0,
		name: company.unit,
		neighborhood: "Centro",
		neighborhoodDelivery: null,
		phone: null,
		prepTimeMaxMinutes: 30,
		prepTimeMinMinutes: 20,
		promotionalImages: [],
		ratingAverage: null,
		ratingCount: 0,
		slug: "centro",
		whatsApp: null,
		xUrl: null,
	};
	return {
		"GET /auth/get-session": {
			session: {
				createdAt,
				expiresAt: "2099-01-01T00:00:00.000Z",
				id: "session",
				token: "token",
				updatedAt: createdAt,
				userId: "user",
			},
			user: {
				createdAt,
				email: `maria@${company.slug}.test`,
				emailVerified: true,
				id: "user",
				name: "Maria Silva",
				role: "customer",
				updatedAt: createdAt,
			},
		},
		"GET /branding/": {
			address: null,
			allowThemeToggle: true,
			cnpj: null,
			companyName: company.name,
			companySlug: company.slug,
			defaultTheme: "light",
			fontDisplay: company.font,
			fontDisplayScale: null,
			fontDisplayUrl: null,
			fontDisplayWeight: null,
			fontFamily: company.font,
			fontFamilyScale: null,
			fontFamilyUrl: null,
			fontFamilyWeight: null,
			footerFacebookUrl: null,
			footerInstagramUrl: null,
			footerPaymentMethods: [],
			footerSupportEmail: null,
			footerText: null,
			footerWhatsApp: null,
			ga4Id: null,
			gtmId: null,
			legalName: null,
			logoUrl: logo(company),
			loyaltyEnabled: false,
			metaPixelId: null,
			mobileIconUrl: null,
			orderStatusEmailTemplates: null,
			orderStatusWhatsAppTemplates: null,
			privacyContactEmail: null,
			privacyContactPhone: null,
			themeColors: { dark: colors, light: colors },
			unitFallbackImageUrl: null,
			welcomeDescription: null,
			welcomeEyebrow: null,
			welcomeTitle: null,
			welcomeTitleAccent: null,
			whatsAppEnabled: true,
		},
		"GET /customers/me": {
			addresses: [
				{
					addressLine: company.address,
					city: "Recife",
					complement: null,
					createdAt,
					customerId: "customer",
					deletedAt: null,
					id: "address",
					isDefault: true,
					label: null,
					latitude: null,
					longitude: null,
					neighborhood: "Centro",
					number: "100",
					reference: null,
					state: "PE",
					updatedAt: createdAt,
					zipCode: "50000000",
				},
			],
			companyId: company.slug,
			cpf: "52998224725",
			createdAt,
			domId: null,
			id: "customer",
			notificationEmail: true,
			notificationWhatsApp: true,
			phone: "5581911111111",
			updatedAt: createdAt,
			userId: "user",
		},
		"GET /orders/mine": [
			{
				createdAt,
				deliveryMethod: "delivery",
				displayNumber: 42,
				id: "order",
				itemsCount: 1,
				status: "recebido",
				total: 2500,
				unitName: company.unit,
				unitSlug: "centro",
			},
		],
		"GET /payments/cards": [],
		"GET /public/reviews": [],
		"GET /public/units": [unit],
		"GET /public/units/centro/menu": [
			{
				categoryId: "category",
				categoryName: "Destaques",
				items: [
					{
						cashbackPercent: null,
						description: "",
						featuredRank: null,
						fromPriceCents: 2000,
						id: "item",
						imageUrl: "",
						optionGroups: [],
						popularity: 0,
						priceCents: 2000,
						productFees: [],
						productId: "product",
						productSlug: "product",
						ratingAverage: null,
						ratingCount: 0,
						regularPriceCents: 2000,
						tags: [],
						title: company.product,
					},
				],
			},
		],
		"POST /orders/fees/quote": {
			baseAmountCents: 2500,
			buyerFeeTotalCents: 0,
			embeddedFeeTotalCents: 0,
			fees: [],
			totalAmountCents: 2500,
			visibleFeeTotalCents: 0,
		},
		"POST /public/freight/simulate": {
			deliveryFee: 500,
			distanceKm: 1,
			etaMaxMinutes: 40,
			etaMinMinutes: 30,
			neighborhood: "Centro",
		},
	};
}

const contentTypes: Record<string, string> = {
	".css": "text/css",
	".html": "text/html",
	".js": "text/javascript",
	".mp3": "audio/mpeg",
	".svg": "image/svg+xml",
	".woff2": "font/woff2",
};

/** Same rules as the static server of the image: files, a 404 for missing assets, the page for everything else. */
function serveBuild(route: Route, path: string, config: object) {
	if (path === "/config.js")
		return route.fulfill({
			body: `window.__APP_CONFIG__ = ${JSON.stringify(config)};`,
			contentType: "text/javascript",
		});
	const file = join(dist, path);
	const exists = existsSync(file) && statSync(file).isFile();
	if (!exists && extname(path)) return route.fulfill({ status: 404 });
	const served = exists ? file : join(dist, "index.html");
	return route.fulfill({ body: readFileSync(served), contentType: contentTypes[extname(served)] });
}

export interface ApiCall {
	method: string;
	path: string;
}

export interface OpenOptions {
	/** Return a status to replace the answer, or "offline" to drop the connection. */
	fault?: (call: ApiCall, attempt: number) => number | "offline" | undefined;
	/** Delay of every API answer, to make the first paint observable. */
	latencyMs?: number;
	/** `companySlug` written by the deployment in /config.js; empty in the shared deployment. */
	withSlug?: boolean;
}

/** Serves the build on the domain of the company and answers its API, without any request leaving the machine. */
export async function openStorefront(page: Page, company: Company, options: OpenOptions = {}) {
	const { fault, latencyMs = 0, withSlug = false } = options;
	const responses = apiResponses(company);
	const attempts = new Map<string, number>();
	const calls: ApiCall[] = [];
	const unexpected: string[] = [];
	const origin = `https://${company.domain}`;

	await page.context().route("**/*", async route => {
		const request = route.request();
		const url = new URL(request.url());
		if (url.host === company.domain)
			return serveBuild(
				route,
				decodeURIComponent(url.pathname),
				withSlug ? { companySlug: company.slug } : {},
			);
		if (url.host === `cdn.${company.domain}`)
			return route.fulfill({
				body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>',
				contentType: "image/svg+xml",
			});
		// Google Fonts is optional for the page.
		if (url.host.endsWith(".googleapis.com") || url.host.endsWith(".gstatic.com"))
			return route.fulfill({ body: "", contentType: "text/css" });
		if (url.host !== `api.${company.domain}`) {
			unexpected.push(`${request.method()} ${request.url()}`);
			return route.abort();
		}

		const headers = {
			"access-control-allow-credentials": "true",
			"access-control-allow-headers": "content-type,x-time-zone,x-unit-slug",
			"access-control-allow-methods": "DELETE,GET,PATCH,POST,PUT",
			"access-control-allow-origin": origin,
		};
		if (request.method() === "OPTIONS") return route.fulfill({ headers, status: 204 });

		const call = { method: request.method(), path: url.pathname };
		const key = `${call.method} ${call.path}`;
		const attempt = (attempts.get(key) ?? 0) + 1;
		attempts.set(key, attempt);
		calls.push(call);
		if (latencyMs) await new Promise(resolve => setTimeout(resolve, latencyMs));

		const failure = fault?.(call, attempt);
		if (failure === "offline") return route.abort();
		if (failure) return route.fulfill({ headers, json: { error: "UNAVAILABLE" }, status: failure });

		// An empty or foreign slug is exactly what the shared image must never send.
		const slug = url.searchParams.get("slug") ?? (request.postDataJSON() as { slug?: string } | null)?.slug;
		if (!(key in responses) || (slug !== undefined && slug !== company.slug)) {
			unexpected.push(`${key}${url.search}`);
			return route.fulfill({ headers, json: { error: "UNEXPECTED" }, status: 404 });
		}
		return route.fulfill({ headers, json: responses[key] });
	});

	await page.addInitScript(() => {
		// Decided beforehand: the banner would cover the page.
		localStorage.setItem(
			"privacy-consent",
			JSON.stringify({
				state: {
					analytics: false,
					decidedAt: "2026-12-01T00:00:00.000Z",
					marketing: false,
					policyVersion: "2026-10-29",
				},
				version: 0,
			}),
		);
	});
	return { calls, goto: (path: string) => page.goto(origin + path), origin, unexpected };
}

export const test = base;
export { expect };
