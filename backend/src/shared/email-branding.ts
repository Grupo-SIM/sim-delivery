export interface EmailBranding {
	companyName: string;
	fontFamily: string;
	logoUrl: string | null;
	themeColors: {
		background: string;
		border: string;
		card: string;
		foreground: string;
		muted: string;
		mutedForeground: string;
		primary: string;
		primaryForeground: string;
		surfaceSunken: string;
	};
}

interface BrandedCompany {
	fontFamily: string | null;
	logoUrl: string | null;
	name: string;
	themeColors: unknown;
}

/** Email identity of a company, or the neutral one when there is no company. */
export function createEmailBranding(
	company: BrandedCompany | null,
	fallbackName = "Delivery",
): EmailBranding {
	const colors = (company?.themeColors as { light?: Record<string, string> } | null | undefined)?.light;
	return {
		companyName: company?.name ?? fallbackName,
		fontFamily: company?.fontFamily?.trim() || "Inter",
		logoUrl: company?.logoUrl?.trim() || null,
		themeColors: {
			background: colors?.background?.trim() || "#ffffff",
			border: colors?.border?.trim() || "#d4d4d4",
			card: colors?.card?.trim() || "#ffffff",
			foreground: colors?.foreground?.trim() || "#000000",
			muted: colors?.muted?.trim() || "#f5f5f5",
			mutedForeground: colors?.mutedForeground?.trim() || "#525252",
			primary: colors?.primary?.trim() || "#000000",
			primaryForeground: colors?.primaryForeground?.trim() || "#ffffff",
			surfaceSunken: colors?.surfaceSunken?.trim() || "#f5f5f5",
		},
	};
}
