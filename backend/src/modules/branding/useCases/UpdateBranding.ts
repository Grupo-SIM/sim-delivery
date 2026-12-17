import { encryptSimpaySecret } from "@/shared/infra/simpay-secrets";
import { UserErrors } from "@/modules/users/errors";
import { WithdrawalErrors } from "@/modules/withdrawals/errors";
import { DomainError } from "@/shared/errors";
import { isValidMerchantDocument } from "@/shared/merchant-document";
import { simpayIntegrationKey, type SimpayClient } from "@/shared/infra/simpay";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { BrandingReturn, UpdateBrandingDTO } from "../dtos";
import { normalizeOrderStatusWhatsAppTemplates } from "../orderStatusWhatsAppTemplates";
import { normalizeOrderStatusEmailTemplates } from "../orderStatusEmailTemplates";

export class UpdateBranding {
	constructor(
		private readonly prisma: PrismaInstance,
		private readonly simpay?: Pick<SimpayClient, "provisionMerchant">,
	) {}

	async execute({
		metaCapiToken,
        legalName,
        cnpj,
        address,
        privacyContactEmail,
        privacyContactPhone,
        welcomeEyebrow,
		welcomeTitle,
		welcomeTitleAccent,
		welcomeDescription,
		allowThemeToggle,
		loyaltyEnabled,
		companyId,
		defaultTheme,
		footerFacebookUrl,
		footerInstagramUrl,
		footerPaymentMethods,
		footerSupportEmail,
		fontDisplay,
		fontDisplayUrl,
		fontFamily,
		fontFamilyUrl,
		fontDisplayScale,
		fontDisplayWeight,
		fontFamilyScale,
		fontFamilyWeight,
		footerText,
		footerWhatsApp,
		ga4Id,
		gtmId,
		logoUrl,
		metaPixelId,
		mobileIconUrl,
		orderStatusEmailTemplates,
		orderStatusWhatsAppTemplates,
		themeColors,
		unitFallbackImageUrl,
	}: UpdateBrandingDTO): Promise<BrandingReturn> {
		if (!companyId) throw new DomainError(UserErrors.FORBIDDEN);

		if (cnpj !== undefined || legalName !== undefined) await this.syncMerchant(companyId, cnpj, legalName);

		const company = await this.prisma.company.update({
			data: {
    metaCapiToken: metaCapiToken === undefined ? undefined : metaCapiToken.trim() ? encryptSimpaySecret(metaCapiToken.trim()) : null,
    legalName: legalName === undefined ? undefined : legalName.trim() || null,
    cnpj: cnpj === undefined ? undefined : cnpj.trim() || null,
    address: address === undefined ? undefined : address.trim() || null,
    privacyContactEmail: privacyContactEmail === undefined ? undefined : privacyContactEmail.trim() || null,
    privacyContactPhone: privacyContactPhone === undefined ? undefined : privacyContactPhone.trim() || null,

				welcomeEyebrow,
				welcomeTitle,
				welcomeTitleAccent,
				welcomeDescription,
				allowThemeToggle,
				loyaltyEnabled,
				defaultTheme,
				fontDisplay,
				fontDisplayUrl: fontDisplayUrl ?? (fontDisplay ? null : undefined),
				fontFamily,
				fontFamilyUrl: fontFamilyUrl ?? (fontFamily ? null : undefined),
				fontDisplayScale,
				fontDisplayWeight,
				fontFamilyScale,
				fontFamilyWeight,
				footerFacebookUrl,
				footerInstagramUrl,
				footerPaymentMethods,
				footerSupportEmail,
				footerText,
				footerWhatsApp,
				ga4Id: ga4Id === undefined ? undefined : ga4Id.trim() || null,
				gtmId: gtmId === undefined ? undefined : gtmId.trim() || null,
				logoUrl,
				metaPixelId: metaPixelId === undefined ? undefined : metaPixelId.trim() || null,
				mobileIconUrl,
				orderStatusEmailTemplates,
				orderStatusWhatsAppTemplates,
				themeColors,
				unitFallbackImageUrl,
			},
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
			where: { id: companyId },
		});

		return {
			welcomeEyebrow: company.welcomeEyebrow ?? null,
			welcomeTitle: company.welcomeTitle ?? null,
			welcomeTitleAccent: company.welcomeTitleAccent ?? null,
			welcomeDescription: company.welcomeDescription ?? null,
			allowThemeToggle: company.allowThemeToggle,
			loyaltyEnabled: company.loyaltyEnabled,
			companyName: company.name,
			defaultTheme: company.defaultTheme === "dark" ? "dark" : "light",
			fontDisplay: company.fontDisplay ?? null,
			fontDisplayUrl: company.fontDisplayUrl ?? null,
			fontFamily: company.fontFamily ?? null,
			fontFamilyUrl: company.fontFamilyUrl ?? null,
			fontDisplayScale: company.fontDisplayScale ?? null,
			fontDisplayWeight: company.fontDisplayWeight ?? null,
			fontFamilyScale: company.fontFamilyScale ?? null,
			fontFamilyWeight: company.fontFamilyWeight ?? null,
			footerFacebookUrl: company.footerFacebookUrl ?? null,
			footerInstagramUrl: company.footerInstagramUrl ?? null,
			footerPaymentMethods: company.footerPaymentMethods,
			footerSupportEmail: company.footerSupportEmail ?? null,
			footerText: company.footerText ?? null,
			footerWhatsApp: company.footerWhatsApp ?? null,
			ga4Id: company.ga4Id ?? null,
			gtmId: company.gtmId ?? null,
			logoUrl: company.logoUrl ?? null,
			metaPixelId: company.metaPixelId ?? null,
            legalName: company.legalName ?? null,
            cnpj: company.cnpj ?? null,
            address: company.address ?? null,
            privacyContactEmail: company.privacyContactEmail ?? null,
            privacyContactPhone: company.privacyContactPhone ?? null,

			mobileIconUrl: company.mobileIconUrl ?? null,
			orderStatusEmailTemplates: normalizeOrderStatusEmailTemplates(company.orderStatusEmailTemplates),
			orderStatusWhatsAppTemplates: normalizeOrderStatusWhatsAppTemplates(
				company.orderStatusWhatsAppTemplates,
			),
			themeColors: (company.themeColors as BrandingReturn["themeColors"]) ?? null,
			unitFallbackImageUrl: company.unitFallbackImageUrl ?? null,
			whatsAppEnabled: Boolean(company.whatsAppConnection?.connectedPhone),
		};
	}

	/** Keeps SimIntPay's merchant (company CNPJ and legal name) identical to what is saved here. */
	private async syncMerchant(companyId: string, cnpj: string | undefined, legalName: string | undefined) {
		const company = await this.prisma.company.findUnique({ where: { id: companyId } });
		if (!company) return;
		const nextCnpj = cnpj === undefined ? company.cnpj : cnpj.trim() || null;
		const nextLegalName = legalName === undefined ? company.legalName : legalName.trim() || null;
		if (nextCnpj && !isValidMerchantDocument(nextCnpj)) throw new DomainError(WithdrawalErrors.WITHDRAWAL_INVALID_CNPJ);
		if (!this.simpay || !nextCnpj || (nextCnpj === company.cnpj && nextLegalName === company.legalName)) return;
		try {
			await this.simpay.provisionMerchant({
				cnpj: nextCnpj,
				externalMerchantId: company.id,
				integrationKey: simpayIntegrationKey(company.slug),
				legalName: nextLegalName ?? company.name,
			});
		} catch (error) {
			throw new DomainError(WithdrawalErrors.WITHDRAWAL_PROVIDER_ERROR, error instanceof Error ? error.message : undefined);
		}
	}
}
