import type { GetBranding200, GetBrandingWhatsapp200 } from "@/lib/api/generated/api";
import type { Company } from "../../company";
import { defineDomain, type Wire } from "../domain";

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

function brandingOf(company: Company): Wire<GetBranding200> {
	const colors = palette(company.color);
	return {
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
		logoUrl: `https://cdn.${company.domain}/logo.svg`,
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
	};
}

/** A connected WhatsApp session: no warning and no red dot in the panel. */
export const connectedWhatsApp = (): Wire<GetBrandingWhatsapp200> => ({
	configured: true,
	connectedPhone: "5581900000000",
	lastConnectedAt: "2026-01-01T12:00:00.000Z",
	lastError: null,
	lastSyncedAt: "2026-01-01T12:00:00.000Z",
	sessionName: "session",
	status: "WORKING",
});

/** What the account sees right after asking for a new session: the QR code of a phone nobody connected yet. */
export const waitingForQr = (): Wire<GetBrandingWhatsapp200> => ({
	...connectedWhatsApp(),
	connectedPhone: null,
	status: "SCAN_QR_CODE",
});

export const disconnectedWhatsApp = (): Wire<GetBrandingWhatsapp200> => ({
	...connectedWhatsApp(),
	connectedPhone: null,
	status: "STOPPED",
});

export const qrCode = {
	dataUrl:
		"data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2264%22 height=%2264%22/%3E",
};

/** Sent empty or null, these are stored as null; the other texts are stored as they come. */
const NULLED = [
	"address",
	"cnpj",
	"footerFacebookUrl",
	"footerInstagramUrl",
	"footerSupportEmail",
	"ga4Id",
	"gtmId",
	"legalName",
	"logoUrl",
	"metaPixelId",
	"mobileIconUrl",
	"privacyContactEmail",
	"privacyContactPhone",
];

const branding = defineDomain(
	"branding",
	({ scenario }) => ({
		branding: brandingOf(scenario.company),
		hasMetaCapiToken: false,
		whatsApp: connectedWhatsApp(),
	}),
	{
		"GET /branding": (_, state) => state.branding,
		"GET /branding/tracking-settings": (_, { hasMetaCapiToken }) => ({ hasMetaCapiToken }),
		"GET /branding/whatsapp": (_, state) => state.whatsApp,
		"GET /branding/whatsapp/qr": () => qrCode,
		"POST /branding/whatsapp/disconnect": (_, state) => {
			state.whatsApp = disconnectedWhatsApp();
			return state.whatsApp;
		},
		"POST /branding/whatsapp/session": (_, state) => {
			state.whatsApp = waitingForQr();
			return state.whatsApp;
		},
		// A field that is not sent keeps its value.
		"PUT /branding": ({ body: { metaCapiToken, ...changes } }, state) => {
			if (metaCapiToken !== undefined) state.hasMetaCapiToken = Boolean(metaCapiToken.trim());
			for (const name of NULLED)
				if (name in changes)
					changes[name] = typeof changes[name] === "string" ? changes[name].trim() || null : null;
			// Choosing a known font drops the uploaded file.
			for (const font of ["fontDisplay", "fontFamily"]) if (changes[font]) changes[`${font}Url`] ??= null;
			return Object.assign(state.branding, changes);
		},
	},
);
export default branding;
