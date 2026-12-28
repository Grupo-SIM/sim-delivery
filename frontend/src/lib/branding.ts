import { resolveThemeColors, type ThemeColors } from "./theme-colors";

export interface Branding {
	welcomeEyebrow?: string | null;
	welcomeTitle?: string | null;
	welcomeTitleAccent?: string | null;
	welcomeDescription?: string | null;
	allowThemeToggle: boolean;
	defaultTheme: "dark" | "light";
	apiUrl: string;
	companyName: string;
	companySlug: string;
	fontDisplay: string;
	fontDisplayUrl: string | null;
	fontFamily: string;
	fontFamilyUrl: string | null;
	fontDisplayScale?: number | null;
	fontDisplayWeight?: number | null;
	fontFamilyScale?: number | null;
	fontFamilyWeight?: number | null;
	footerFacebookUrl?: string | null;
	footerInstagramUrl?: string | null;
	footerPaymentMethods?: string[];
	footerSupportEmail?: string | null;
	footerText: string | null;
	footerWhatsApp?: string | null;
	ga4Id: string | null;
	gtmId: string | null;
	logoUrl: string;
	mobileIconUrl?: string | null;
	metaPixelId: string | null;
	packageName: string;
	siteUrl: string;
	themeColors: ThemeColors;
	whatsAppEnabled: boolean;
}

/**
 * Neutral defaults for the generic web build; live company branding is fetched at runtime via `GET /branding`.
 * Tauri desktop/mobile builds overwrite this module via `frontend/scripts/inject.ts`.
 */
export const branding: Branding = {
	allowThemeToggle: true,
	apiUrl: "",
	companyName: "Delivery",
	companySlug: "",
	defaultTheme: "light",
	fontDisplay: "Inter",
	fontDisplayScale: null,
	fontDisplayUrl: null,
	fontDisplayWeight: null,
	fontFamily: "Inter",
	fontFamilyScale: null,
	fontFamilyUrl: null,
	fontFamilyWeight: null,
	footerText: null,
	ga4Id: null,
	gtmId: null,
	logoUrl: "",
	metaPixelId: null,
	packageName: "com.jbmidia.delivery",
	siteUrl: "",
	themeColors: resolveThemeColors(null),
	welcomeDescription: null,
	welcomeEyebrow: null,
	welcomeTitle: null,
	welcomeTitleAccent: null,
	whatsAppEnabled: false,
};
