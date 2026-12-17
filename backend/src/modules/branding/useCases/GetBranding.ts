import type { PrismaInstance } from "@/shared/infra/sql";
import type { BrandingReturn, GetBrandingQuery } from "../dtos";
import { normalizeOrderStatusWhatsAppTemplates } from "../orderStatusWhatsAppTemplates";
import { normalizeOrderStatusEmailTemplates } from "../orderStatusEmailTemplates";

export class GetBranding {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute({ slug }: GetBrandingQuery): Promise<BrandingReturn> {
		const company = await this.prisma.company.findUnique({
			select: {
				allowThemeToggle: true,
				loyaltyEnabled: true,
				welcomeEyebrow: true,
				welcomeTitle: true,
				welcomeTitleAccent: true,
				welcomeDescription: true,
				defaultTheme: true,
				fontDisplay: true,
				fontDisplayUrl: true,
				fontFamily: true,
				fontFamilyUrl: true,
				fontDisplayScale: true,
				fontDisplayWeight: true,
				fontFamilyScale: true,
				fontFamilyWeight: true,
				footerFacebookUrl: true,
				footerInstagramUrl: true,
				footerPaymentMethods: true,
				footerSupportEmail: true,
				footerText: true,
				footerWhatsApp: true,
				ga4Id: true,
				gtmId: true,
				logoUrl: true,
				metaPixelId: true,
                legalName: true,
                cnpj: true,
                address: true,
                privacyContactEmail: true,
                privacyContactPhone: true,

				mobileIconUrl: true,
				name: true,
				orderStatusEmailTemplates: true,
				orderStatusWhatsAppTemplates: true,
				themeColors: true,
				unitFallbackImageUrl: true,
				whatsAppConnection: { select: { connectedPhone: true } },
			},
			where: { slug },
		});

		return {
			welcomeEyebrow: company?.welcomeEyebrow ?? null,
			welcomeTitle: company?.welcomeTitle ?? null,
			welcomeTitleAccent: company?.welcomeTitleAccent ?? null,
			welcomeDescription: company?.welcomeDescription ?? null,
			allowThemeToggle: company?.allowThemeToggle ?? true,
			loyaltyEnabled: company?.loyaltyEnabled ?? false,
			companyName: company?.name ?? null,
			defaultTheme: company?.defaultTheme === "dark" ? "dark" : "light",
			fontDisplay: company?.fontDisplay ?? null,
			fontDisplayUrl: company?.fontDisplayUrl ?? null,
			fontFamily: company?.fontFamily ?? null,
			fontFamilyUrl: company?.fontFamilyUrl ?? null,
			fontDisplayScale: company?.fontDisplayScale ?? null,
			fontDisplayWeight: company?.fontDisplayWeight ?? null,
			fontFamilyScale: company?.fontFamilyScale ?? null,
			fontFamilyWeight: company?.fontFamilyWeight ?? null,
			footerFacebookUrl: company?.footerFacebookUrl ?? null,
			footerInstagramUrl: company?.footerInstagramUrl ?? null,
			footerPaymentMethods: company?.footerPaymentMethods ?? [],
			footerSupportEmail: company?.footerSupportEmail ?? null,
			footerText: company?.footerText ?? null,
			footerWhatsApp: company?.footerWhatsApp ?? null,
			ga4Id: company?.ga4Id ?? null,
			gtmId: company?.gtmId ?? null,
			logoUrl: company?.logoUrl ?? null,
			metaPixelId: company?.metaPixelId ?? null,
            legalName: company?.legalName ?? null,
            cnpj: company?.cnpj ?? null,
            address: company?.address ?? null,
            privacyContactEmail: company?.privacyContactEmail ?? null,
            privacyContactPhone: company?.privacyContactPhone ?? null,

			mobileIconUrl: company?.mobileIconUrl ?? null,
			orderStatusEmailTemplates: normalizeOrderStatusEmailTemplates(company?.orderStatusEmailTemplates),
			orderStatusWhatsAppTemplates: normalizeOrderStatusWhatsAppTemplates(
				company?.orderStatusWhatsAppTemplates,
			),
			themeColors: (company?.themeColors as BrandingReturn["themeColors"]) ?? null,
			unitFallbackImageUrl: company?.unitFallbackImageUrl ?? null,
			whatsAppEnabled: Boolean(company?.whatsAppConnection?.connectedPhone),
		};
	}
}
