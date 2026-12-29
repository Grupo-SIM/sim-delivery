import type { PrismaInstance } from "@/shared/infra/sql";
import { resolveCompanySlug } from "@/shared/resolve-company-slug";
import type { BrandingReturn, GetBrandingQuery } from "../dtos";
import { normalizeOrderStatusEmailTemplates } from "../orderStatusEmailTemplates";
import { normalizeOrderStatusWhatsAppTemplates } from "../orderStatusWhatsAppTemplates";

export class GetBranding {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute({ slug }: GetBrandingQuery): Promise<BrandingReturn> {
		const resolvedSlug = resolveCompanySlug(slug);
		const company = resolvedSlug
			? await this.prisma.company.findUnique({
					select: {
						address: true,
						allowThemeToggle: true,
						cnpj: true,
						defaultTheme: true,
						fontDisplay: true,
						fontDisplayScale: true,
						fontDisplayUrl: true,
						fontDisplayWeight: true,
						fontFamily: true,
						fontFamilyScale: true,
						fontFamilyUrl: true,
						fontFamilyWeight: true,
						footerFacebookUrl: true,
						footerInstagramUrl: true,
						footerPaymentMethods: true,
						footerSupportEmail: true,
						footerText: true,
						footerWhatsApp: true,
						ga4Id: true,
						gtmId: true,
						legalName: true,
						logoUrl: true,
						loyaltyEnabled: true,
						metaPixelId: true,

						mobileIconUrl: true,
						name: true,
						orderStatusEmailTemplates: true,
						orderStatusWhatsAppTemplates: true,
						privacyContactEmail: true,
						privacyContactPhone: true,
						slug: true,
						themeColors: true,
						unitFallbackImageUrl: true,
						welcomeDescription: true,
						welcomeEyebrow: true,
						welcomeTitle: true,
						welcomeTitleAccent: true,
						whatsAppConnection: { select: { connectedPhone: true } },
					},
					where: { slug: resolvedSlug },
				})
			: null;

		return {
			address: company?.address ?? null,
			allowThemeToggle: company?.allowThemeToggle ?? true,
			cnpj: company?.cnpj ?? null,
			companyName: company?.name ?? null,
			companySlug: company?.slug ?? null,
			defaultTheme: company?.defaultTheme === "dark" ? "dark" : "light",
			fontDisplay: company?.fontDisplay ?? null,
			fontDisplayScale: company?.fontDisplayScale ?? null,
			fontDisplayUrl: company?.fontDisplayUrl ?? null,
			fontDisplayWeight: company?.fontDisplayWeight ?? null,
			fontFamily: company?.fontFamily ?? null,
			fontFamilyScale: company?.fontFamilyScale ?? null,
			fontFamilyUrl: company?.fontFamilyUrl ?? null,
			fontFamilyWeight: company?.fontFamilyWeight ?? null,
			footerFacebookUrl: company?.footerFacebookUrl ?? null,
			footerInstagramUrl: company?.footerInstagramUrl ?? null,
			footerPaymentMethods: company?.footerPaymentMethods ?? [],
			footerSupportEmail: company?.footerSupportEmail ?? null,
			footerText: company?.footerText ?? null,
			footerWhatsApp: company?.footerWhatsApp ?? null,
			ga4Id: company?.ga4Id ?? null,
			gtmId: company?.gtmId ?? null,
			legalName: company?.legalName ?? null,
			logoUrl: company?.logoUrl ?? null,
			loyaltyEnabled: company?.loyaltyEnabled ?? false,
			metaPixelId: company?.metaPixelId ?? null,

			mobileIconUrl: company?.mobileIconUrl ?? null,
			orderStatusEmailTemplates: normalizeOrderStatusEmailTemplates(company?.orderStatusEmailTemplates),
			orderStatusWhatsAppTemplates: normalizeOrderStatusWhatsAppTemplates(
				company?.orderStatusWhatsAppTemplates,
			),
			privacyContactEmail: company?.privacyContactEmail ?? null,
			privacyContactPhone: company?.privacyContactPhone ?? null,
			themeColors: (company?.themeColors as BrandingReturn["themeColors"]) ?? null,
			unitFallbackImageUrl: company?.unitFallbackImageUrl ?? null,
			welcomeDescription: company?.welcomeDescription ?? null,
			welcomeEyebrow: company?.welcomeEyebrow ?? null,
			welcomeTitle: company?.welcomeTitle ?? null,
			welcomeTitleAccent: company?.welcomeTitleAccent ?? null,
			whatsAppEnabled: Boolean(company?.whatsAppConnection?.connectedPhone),
		};
	}
}
