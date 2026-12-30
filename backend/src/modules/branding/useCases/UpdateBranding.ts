import { UserErrors } from "@/modules/users/errors";
import { WithdrawalErrors } from "@/modules/withdrawals/errors";
import { DomainError } from "@/shared/errors";
import { type SimpayClient, simpayIntegrationKey } from "@/shared/infra/simpay";
import { encryptSimpaySecret } from "@/shared/infra/simpay-secrets";
import type { PrismaInstance } from "@/shared/infra/sql";
import { isValidMerchantDocument } from "@/shared/merchant-document";
import type { BrandingReturn, UpdateBrandingDTO } from "../dtos";
import { normalizeOrderStatusEmailTemplates } from "../orderStatusEmailTemplates";
import { normalizeOrderStatusWhatsAppTemplates } from "../orderStatusWhatsAppTemplates";

/** Keeps undefined as "unchanged" and turns null, blank or padded text into a clean value. */
function clearable(value: string | null | undefined): string | null | undefined {
	return value === undefined ? undefined : value?.trim() || null;
}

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
				address: address === undefined ? undefined : address.trim() || null,
				allowThemeToggle,
				cnpj: cnpj === undefined ? undefined : cnpj.trim() || null,
				defaultTheme,
				fontDisplay,
				fontDisplayScale,
				fontDisplayUrl: fontDisplayUrl ?? (fontDisplay ? null : undefined),
				fontDisplayWeight,
				fontFamily,
				fontFamilyScale,
				fontFamilyUrl: fontFamilyUrl ?? (fontFamily ? null : undefined),
				fontFamilyWeight,
				footerFacebookUrl: clearable(footerFacebookUrl),
				footerInstagramUrl: clearable(footerInstagramUrl),
				footerPaymentMethods,
				footerSupportEmail: clearable(footerSupportEmail),
				footerText,
				footerWhatsApp,
				ga4Id: ga4Id === undefined ? undefined : ga4Id.trim() || null,
				gtmId: gtmId === undefined ? undefined : gtmId.trim() || null,
				legalName: legalName === undefined ? undefined : legalName.trim() || null,
				logoUrl: clearable(logoUrl),
				loyaltyEnabled,
				metaCapiToken:
					metaCapiToken === undefined
						? undefined
						: metaCapiToken.trim()
							? encryptSimpaySecret(metaCapiToken.trim())
							: null,
				metaPixelId: metaPixelId === undefined ? undefined : metaPixelId.trim() || null,
				mobileIconUrl: clearable(mobileIconUrl),
				orderStatusEmailTemplates,
				orderStatusWhatsAppTemplates,
				privacyContactEmail:
					privacyContactEmail === undefined ? undefined : privacyContactEmail.trim() || null,
				privacyContactPhone:
					privacyContactPhone === undefined ? undefined : privacyContactPhone.trim() || null,
				themeColors,
				unitFallbackImageUrl,
				welcomeDescription,

				welcomeEyebrow,
				welcomeTitle,
				welcomeTitleAccent,
			},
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
			where: { id: companyId },
		});

		return {
			address: company.address ?? null,
			allowThemeToggle: company.allowThemeToggle,
			cnpj: company.cnpj ?? null,
			companyName: company.name,
			companySlug: company.slug,
			defaultTheme: company.defaultTheme === "dark" ? "dark" : "light",
			fontDisplay: company.fontDisplay ?? null,
			fontDisplayScale: company.fontDisplayScale ?? null,
			fontDisplayUrl: company.fontDisplayUrl ?? null,
			fontDisplayWeight: company.fontDisplayWeight ?? null,
			fontFamily: company.fontFamily ?? null,
			fontFamilyScale: company.fontFamilyScale ?? null,
			fontFamilyUrl: company.fontFamilyUrl ?? null,
			fontFamilyWeight: company.fontFamilyWeight ?? null,
			footerFacebookUrl: company.footerFacebookUrl ?? null,
			footerInstagramUrl: company.footerInstagramUrl ?? null,
			footerPaymentMethods: company.footerPaymentMethods,
			footerSupportEmail: company.footerSupportEmail ?? null,
			footerText: company.footerText ?? null,
			footerWhatsApp: company.footerWhatsApp ?? null,
			ga4Id: company.ga4Id ?? null,
			gtmId: company.gtmId ?? null,
			legalName: company.legalName ?? null,
			logoUrl: company.logoUrl ?? null,
			loyaltyEnabled: company.loyaltyEnabled,
			metaPixelId: company.metaPixelId ?? null,

			mobileIconUrl: company.mobileIconUrl ?? null,
			orderStatusEmailTemplates: normalizeOrderStatusEmailTemplates(company.orderStatusEmailTemplates),
			orderStatusWhatsAppTemplates: normalizeOrderStatusWhatsAppTemplates(
				company.orderStatusWhatsAppTemplates,
			),
			privacyContactEmail: company.privacyContactEmail ?? null,
			privacyContactPhone: company.privacyContactPhone ?? null,
			themeColors: (company.themeColors as BrandingReturn["themeColors"]) ?? null,
			unitFallbackImageUrl: company.unitFallbackImageUrl ?? null,
			welcomeDescription: company.welcomeDescription ?? null,
			welcomeEyebrow: company.welcomeEyebrow ?? null,
			welcomeTitle: company.welcomeTitle ?? null,
			welcomeTitleAccent: company.welcomeTitleAccent ?? null,
			whatsAppEnabled: Boolean(company.whatsAppConnection?.connectedPhone),
		};
	}

	/** Keeps SimIntPay's merchant (company CNPJ and legal name) identical to what is saved here. */
	private async syncMerchant(companyId: string, cnpj: string | undefined, legalName: string | undefined) {
		const company = await this.prisma.company.findUnique({ where: { id: companyId } });
		if (!company) return;
		const nextCnpj = cnpj === undefined ? company.cnpj : cnpj.trim() || null;
		const nextLegalName = legalName === undefined ? company.legalName : legalName.trim() || null;
		if (nextCnpj && !isValidMerchantDocument(nextCnpj))
			throw new DomainError(WithdrawalErrors.WITHDRAWAL_INVALID_CNPJ);
		// Checked before the provider: saving would fail afterwards, leaving the two sides different.
		if (nextCnpj && nextCnpj !== company.cnpj) {
			const owner = await this.prisma.company.findUnique({ select: { id: true }, where: { cnpj: nextCnpj } });
			if (owner) throw new DomainError(WithdrawalErrors.WITHDRAWAL_CNPJ_TAKEN);
		}
		if (!this.simpay || !nextCnpj || (nextCnpj === company.cnpj && nextLegalName === company.legalName))
			return;
		try {
			await this.simpay.provisionMerchant({
				cnpj: nextCnpj,
				externalMerchantId: company.id,
				integrationKey: simpayIntegrationKey(company.slug),
				legalName: nextLegalName ?? company.name,
			});
		} catch (error) {
			throw new DomainError(
				WithdrawalErrors.WITHDRAWAL_PROVIDER_ERROR,
				error instanceof Error ? error.message : undefined,
			);
		}
	}
}
