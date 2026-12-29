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

const branding = defineDomain(
	"branding",
	({ scenario }) => ({ branding: brandingOf(scenario.company), whatsApp: connectedWhatsApp() }),
	{
		"GET /branding": (_, state) => state.branding,
		"GET /branding/whatsapp": (_, state) => state.whatsApp,
	},
);
export default branding;
