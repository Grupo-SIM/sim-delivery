import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Container } from "@/components/ui/Container";
import { ErrorState } from "@/components/ui/ErrorState";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Skeleton } from "@/components/ui/Skeleton";
import { Tooltip } from "@/components/ui/Tooltip";
import { useWhatsAppStatus } from "@/hooks/use-whatsapp-status";
import { getBrandingQueryKey, useGetBranding, usePutBranding } from "@/lib/api";
import { defaultThemeColors, resolveThemeColors, type ThemeColors } from "@/lib/theme-colors";
import { slug } from "@/lib/variant";
import { showToast } from "@/stores";
import {
	BrandAssetsSection,
	WelcomeCopySection,
	CompanyWhatsAppEditor,
	type BrandAssetsState,
	defaultOrderStatusTemplates,
	defaultOrderStatusEmailTemplates,
	emptyOrderStatusEmailTemplates,
	emptyBrandAssets,
	emptyFonts,
	emptyFooter,
	emptyTracking,
	type FontsState,
	FooterSection,
	LoyaltySection,
	type FooterState,
	NotificationTemplatesSection,
	PrivacySection,
	ORDER_STATUS_TEMPLATE_KEYS,
	type OrderStatusTemplates,
	type OrderStatusEmailTemplates,
	ThemeSection,
	TrackingSection,
	type TrackingState,
	TypographySection,
} from "./components";

/** One skeleton per collapsed section card, so the loading state mirrors the settled layout. */
const sectionSkeletonKeys = ["privacy", "theme", "assets", "typography", "footer", "notifications", "tracking"] as const;

function BrandingPage() {
	const { t } = useTranslation();
	const { companyNotConnected } = useWhatsAppStatus();
	const queryClient = useQueryClient();
	const { data: branding, isError, isPending } = useGetBranding(slug ? { slug } : undefined);
	const { mutate } = usePutBranding();
	const [initialized, setInitialized] = useState(false);
	const [saving, setSaving] = useState(false);
	const lastAttempt = useRef<string | null>(null);

	const [allowThemeToggle, setAllowThemeToggle] = useState(true);
	const [loyaltyEnabled, setLoyaltyEnabled] = useState(false);
	const [defaultTheme, setDefaultTheme] = useState<keyof ThemeColors>("light");
	const [themeColors, setThemeColors] = useState<ThemeColors>(defaultThemeColors);
	const [welcomeTitle, setWelcomeTitle] = useState("");
	const [welcomeEyebrow, setWelcomeEyebrow] = useState("");
	const [welcomeDescription, setWelcomeDescription] = useState("");
	const [assets, setAssets] = useState<BrandAssetsState>(emptyBrandAssets);
	const [fonts, setFonts] = useState<FontsState>(emptyFonts);
	const [footer, setFooter] = useState<FooterState>(emptyFooter);
	const [tracking, setTracking] = useState<TrackingState>(emptyTracking);
	const [legalName, setLegalName] = useState("");
	const [address, setAddress] = useState("");
	const [privacyContactEmail, setPrivacyContactEmail] = useState("");
	const [privacyContactPhone, setPrivacyContactPhone] = useState("");
	const [whatsAppOpen, setWhatsAppOpen] = useState(false);
	const [orderStatusTemplates, setOrderStatusTemplates] =
		useState<OrderStatusTemplates>(defaultOrderStatusTemplates);
	const [orderStatusEmailTemplates, setOrderStatusEmailTemplates] =
		useState<OrderStatusEmailTemplates>(emptyOrderStatusEmailTemplates);

	useEffect(() => {
		if (branding && !initialized) {
			setInitialized(true);
			setWelcomeEyebrow(branding.welcomeEyebrow ?? "");
			setWelcomeTitle([branding.welcomeTitle, branding.welcomeTitleAccent].filter(Boolean).join(" "));
			setWelcomeDescription(branding.welcomeDescription ?? "");
			setLegalName(branding.legalName ?? "");
			setAddress(branding.address ?? "");
			setPrivacyContactEmail(branding.privacyContactEmail ?? "");
			setPrivacyContactPhone(branding.privacyContactPhone ?? "");
			setAllowThemeToggle(branding.allowThemeToggle);
			setLoyaltyEnabled(branding.loyaltyEnabled);
			setDefaultTheme(branding.defaultTheme);
			setThemeColors(resolveThemeColors(branding.themeColors));
			setAssets({
				logoUrl: branding.logoUrl ?? "",
				mobileIconUrl: branding.mobileIconUrl ?? "",
			});
			setFonts({
				display: branding.fontDisplay ?? "",
				displayUrl: branding.fontDisplayUrl ?? "",
				family: branding.fontFamily ?? "",
				familyUrl: branding.fontFamilyUrl ?? "",
				displayScale: branding.fontDisplayScale?.toString() ?? "",
				displayWeight: branding.fontDisplayWeight?.toString() ?? "",
				familyScale: branding.fontFamilyScale?.toString() ?? "",
				familyWeight: branding.fontFamilyWeight?.toString() ?? "",
			});
			setFooter({
				facebookUrl: branding.footerFacebookUrl ?? "",
				instagramUrl: branding.footerInstagramUrl ?? "",
				paymentMethods: branding.footerPaymentMethods.join(", "),
				supportEmail: branding.footerSupportEmail ?? "",
				text: branding.footerText ?? "",
				whatsApp: branding.footerWhatsApp ?? "",
			});
			setTracking({
				ga4Id: branding.ga4Id ?? "",
				gtmId: branding.gtmId ?? "",
				metaPixelId: branding.metaPixelId ?? "",
			});
			setOrderStatusTemplates(
				Object.fromEntries(
					ORDER_STATUS_TEMPLATE_KEYS.map(status => {
						const saved = branding.orderStatusWhatsAppTemplates?.[status];
						return [
							status,
							{
								attachments: saved?.attachments ?? [],
								message: saved?.message ?? defaultOrderStatusTemplates[status].message,
							},
						];
					}),
				) as OrderStatusTemplates,
			);
			setOrderStatusEmailTemplates(
				Object.fromEntries(
					ORDER_STATUS_TEMPLATE_KEYS.map(status => [
						status,
						{
							message: branding.orderStatusEmailTemplates?.[status]?.message ?? defaultOrderStatusEmailTemplates[status].message,
							subtitle: branding.orderStatusEmailTemplates?.[status]?.subtitle ?? defaultOrderStatusEmailTemplates[status].subtitle,
							title: branding.orderStatusEmailTemplates?.[status]?.title ?? defaultOrderStatusEmailTemplates[status].title,
						},
					]),
				) as OrderStatusEmailTemplates,
			);
		}
	}, [branding, initialized]);

	const serializedSettings = JSON.stringify({
		legalName: legalName.trim(),
		address: address.trim(),
		privacyContactEmail: privacyContactEmail.trim(),
		privacyContactPhone: privacyContactPhone.trim(),
		welcomeEyebrow,
		welcomeDescription,
		welcomeTitle: welcomeTitle.trim().split(/\s+/)[0] || "",
		welcomeTitleAccent: welcomeTitle.trim().split(/\s+/).slice(1).join(" "),
					allowThemeToggle,
					loyaltyEnabled,
					defaultTheme,
					fontDisplay: fonts.display.trim() || undefined,
					fontDisplayUrl: fonts.displayUrl.trim() || undefined,
					fontFamily: fonts.family.trim() || undefined,
					fontFamilyUrl: fonts.familyUrl.trim() || undefined,
					fontDisplayScale: fonts.displayScale ? Number(fonts.displayScale) : null,
					fontDisplayWeight: fonts.displayWeight ? Number(fonts.displayWeight) : null,
					fontFamilyScale: fonts.familyScale ? Number(fonts.familyScale) : null,
					fontFamilyWeight: fonts.familyWeight ? Number(fonts.familyWeight) : null,
					footerFacebookUrl: footer.facebookUrl.trim() || undefined,
					footerInstagramUrl: footer.instagramUrl.trim() || undefined,
					footerPaymentMethods: footer.paymentMethods
						.split(",")
						.map(method => method.trim())
						.filter(Boolean),
					footerSupportEmail: footer.supportEmail.trim() || undefined,
					footerText: footer.text.trim() || undefined,
					footerWhatsApp: footer.whatsApp.trim() || undefined,
					ga4Id: tracking.ga4Id.trim(),
					gtmId: tracking.gtmId.trim(),
					logoUrl: assets.logoUrl.trim() || undefined,
					metaPixelId: tracking.metaPixelId.trim(),
					mobileIconUrl: assets.mobileIconUrl.trim() || undefined,
					orderStatusEmailTemplates: Object.fromEntries(
						ORDER_STATUS_TEMPLATE_KEYS.map(status => [
							status,
							{
								message: orderStatusEmailTemplates[status].message.trim() || undefined,
								subtitle: orderStatusEmailTemplates[status].subtitle.trim() || undefined,
								title: orderStatusEmailTemplates[status].title.trim() || undefined,
							},
						]),
					),
					orderStatusWhatsAppTemplates: Object.fromEntries(
						ORDER_STATUS_TEMPLATE_KEYS.map(status => [
							status,
							{
								attachments: orderStatusTemplates[status].attachments,
								message: orderStatusTemplates[status].message.trim() || undefined,
							},
						]),
					),
					themeColors,
				});

	useEffect(() => {
		if (!initialized) return;
		if (lastAttempt.current === null) {
			lastAttempt.current = serializedSettings;
			return;
		}
		if (saving || lastAttempt.current === serializedSettings) return;

		// Serialize writes so an older request cannot overwrite newer edits.
		const timer = setTimeout(() => {
			lastAttempt.current = serializedSettings;
			setSaving(true);
			mutate(
				{ data: JSON.parse(serializedSettings) },
				{
					onError: () => showToast(t("admin.branding.saveError"), "negative"),
					onSuccess: () => {
						void queryClient.invalidateQueries({ queryKey: getBrandingQueryKey(slug ? { slug } : undefined) });
						showToast(t("admin.branding.saveSuccess"), "positive");
					},
					onSettled: () => setSaving(false),
				},
			);
		}, 500);
		return () => clearTimeout(timer);
	}, [initialized, mutate, queryClient, saving, serializedSettings, t]);

	return (
		<Container className="space-y-6 py-8" size="md">
			<SectionHeading subtitle={t("admin.branding.subtitle")} title={t("admin.branding.title")} />

			{isPending ? (
				<div className="space-y-3">
					{sectionSkeletonKeys.map(key => (
						<Skeleton className="h-20 w-full rounded-lg" key={key} />
					))}
				</div>
			) : isError ? (
				<ErrorState title={t("admin.branding.loadError")} />
			) : (
				<div className="space-y-3">
					<PrivacySection address={address} cnpj={branding.cnpj} legalName={legalName} onAddressChange={setAddress} onLegalNameChange={setLegalName} onPrivacyContactEmailChange={setPrivacyContactEmail} onPrivacyContactPhoneChange={setPrivacyContactPhone} privacyContactEmail={privacyContactEmail} privacyContactPhone={privacyContactPhone} />
					<ThemeSection
						company={{ name: branding.companyName ?? "SIM Delivery", slug: slug || "empresa", themeColors, fontDisplay: fonts.display, fontFamily: fonts.family }}
						allowThemeToggle={allowThemeToggle}
						defaultTheme={defaultTheme}
						onAllowThemeToggleChange={setAllowThemeToggle}
						onDefaultThemeChange={setDefaultTheme}
						onThemeColorsChange={setThemeColors}
						themeColors={themeColors}
					/>

					<LoyaltySection enabled={loyaltyEnabled} onChange={setLoyaltyEnabled} />

					<WelcomeCopySection title={welcomeTitle} onTitleChange={setWelcomeTitle} eyebrow={welcomeEyebrow} description={welcomeDescription} onEyebrowChange={setWelcomeEyebrow} onDescriptionChange={setWelcomeDescription} />

					<BrandAssetsSection
						assets={assets}
						onChange={changes => setAssets(current => ({ ...current, ...changes }))}
					/>

					<TypographySection
						fonts={fonts}
						onChange={changes => setFonts(current => ({ ...current, ...changes }))}
					/>

					<FooterSection
						footer={footer}
						onChange={changes => setFooter(current => ({ ...current, ...changes }))}
						whatsAppEnabled={branding.whatsAppEnabled}
					/>

					<NotificationTemplatesSection
						companyName={branding.companyName ?? t("admin.branding.emailPreviewCompanyName")}
						emailTemplates={orderStatusEmailTemplates}
						logoUrl={assets.logoUrl}
						onChange={changes => setOrderStatusTemplates(current => ({ ...current, ...changes }))}
						onEmailChange={changes => setOrderStatusEmailTemplates(current => ({ ...current, ...changes }))}
						templates={orderStatusTemplates}
					/>

					<TrackingSection
						onChange={changes => setTracking(current => ({ ...current, ...changes }))}
						tracking={tracking}
					/>

					<Button className="w-fit" onClick={() => setWhatsAppOpen(true)} type="button" variant="outline">
						Configurar WhatsApp global
						{companyNotConnected && (
							<Tooltip content={t("admin.units.whatsApp.notConnectedCompanyHint")}>
								<span aria-label={t("admin.units.whatsApp.notConnectedCompanyHint")} className="size-2.5 shrink-0 rounded-full bg-destructive" role="img" />
							</Tooltip>
						)}
					</Button>

					<CompanyWhatsAppEditor onClose={() => setWhatsAppOpen(false)} open={whatsAppOpen} />
				</div>
			)}
		</Container>
	);
}

export const Route = createFileRoute("/admin/company/")({
	component: BrandingPage,
});
