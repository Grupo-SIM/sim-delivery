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
	type BrandAssetsState,
	CompanyWhatsAppEditor,
	defaultOrderStatusEmailTemplates,
	defaultOrderStatusTemplates,
	emptyBrandAssets,
	emptyFonts,
	emptyFooter,
	emptyOrderStatusEmailTemplates,
	emptyTracking,
	type FontsState,
	FooterSection,
	type FooterState,
	LoyaltySection,
	NotificationTemplatesSection,
	ORDER_STATUS_TEMPLATE_KEYS,
	type OrderStatusEmailTemplates,
	type OrderStatusTemplates,
	PrivacySection,
	ThemeSection,
	TrackingSection,
	type TrackingState,
	TypographySection,
	WelcomeCopySection,
} from "./components";

/** One skeleton per collapsed section card, so the loading state mirrors the settled layout. */
const sectionSkeletonKeys = [
	"privacy",
	"theme",
	"assets",
	"typography",
	"footer",
	"notifications",
	"tracking",
] as const;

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
	const [orderStatusEmailTemplates, setOrderStatusEmailTemplates] = useState<OrderStatusEmailTemplates>(
		emptyOrderStatusEmailTemplates,
	);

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
				displayScale: branding.fontDisplayScale?.toString() ?? "",
				displayUrl: branding.fontDisplayUrl ?? "",
				displayWeight: branding.fontDisplayWeight?.toString() ?? "",
				family: branding.fontFamily ?? "",
				familyScale: branding.fontFamilyScale?.toString() ?? "",
				familyUrl: branding.fontFamilyUrl ?? "",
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
							message:
								branding.orderStatusEmailTemplates?.[status]?.message ??
								defaultOrderStatusEmailTemplates[status].message,
							subtitle:
								branding.orderStatusEmailTemplates?.[status]?.subtitle ??
								defaultOrderStatusEmailTemplates[status].subtitle,
							title:
								branding.orderStatusEmailTemplates?.[status]?.title ??
								defaultOrderStatusEmailTemplates[status].title,
						},
					]),
				) as OrderStatusEmailTemplates,
			);
		}
	}, [branding, initialized]);

	const serializedSettings = JSON.stringify({
		address: address.trim(),
		allowThemeToggle,
		defaultTheme,
		fontDisplay: fonts.display.trim() || undefined,
		fontDisplayScale: fonts.displayScale ? Number(fonts.displayScale) : null,
		fontDisplayUrl: fonts.displayUrl.trim() || undefined,
		fontDisplayWeight: fonts.displayWeight ? Number(fonts.displayWeight) : null,
		fontFamily: fonts.family.trim() || undefined,
		fontFamilyScale: fonts.familyScale ? Number(fonts.familyScale) : null,
		fontFamilyUrl: fonts.familyUrl.trim() || undefined,
		fontFamilyWeight: fonts.familyWeight ? Number(fonts.familyWeight) : null,
		footerFacebookUrl: footer.facebookUrl.trim() || undefined,
		footerInstagramUrl: footer.instagramUrl.trim() || undefined,
		footerPaymentMethods: footer.paymentMethods
			.split(",")
			.map(method => method.trim())
			.filter(Boolean),
		footerSupportEmail: footer.supportEmail.trim() || undefined,
		// Sent even when empty: a missing field keeps its old value. The API refuses the other ones empty.
		footerText: footer.text.trim(),
		footerWhatsApp: footer.whatsApp.trim(),
		ga4Id: tracking.ga4Id.trim(),
		gtmId: tracking.gtmId.trim(),
		legalName: legalName.trim(),
		logoUrl: assets.logoUrl.trim() || undefined,
		loyaltyEnabled,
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
		privacyContactEmail: privacyContactEmail.trim(),
		privacyContactPhone: privacyContactPhone.trim(),
		themeColors,
		welcomeDescription,
		welcomeEyebrow,
		welcomeTitle: welcomeTitle.trim().split(/\s+/)[0] || "",
		welcomeTitleAccent: welcomeTitle.trim().split(/\s+/).slice(1).join(" "),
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
					onSettled: () => setSaving(false),
					onSuccess: () => {
						void queryClient.invalidateQueries({
							queryKey: getBrandingQueryKey(slug ? { slug } : undefined),
						});
						showToast(t("admin.branding.saveSuccess"), "positive");
					},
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
					<PrivacySection
						address={address}
						cnpj={branding.cnpj}
						legalName={legalName}
						onAddressChange={setAddress}
						onLegalNameChange={setLegalName}
						onPrivacyContactEmailChange={setPrivacyContactEmail}
						onPrivacyContactPhoneChange={setPrivacyContactPhone}
						privacyContactEmail={privacyContactEmail}
						privacyContactPhone={privacyContactPhone}
					/>
					<ThemeSection
						allowThemeToggle={allowThemeToggle}
						company={{
							fontDisplay: fonts.display,
							fontFamily: fonts.family,
							name: branding.companyName ?? "SIM Delivery",
							slug: slug || "empresa",
							themeColors,
						}}
						defaultTheme={defaultTheme}
						onAllowThemeToggleChange={setAllowThemeToggle}
						onDefaultThemeChange={setDefaultTheme}
						onThemeColorsChange={setThemeColors}
						themeColors={themeColors}
					/>

					<LoyaltySection enabled={loyaltyEnabled} onChange={setLoyaltyEnabled} />

					<WelcomeCopySection
						description={welcomeDescription}
						eyebrow={welcomeEyebrow}
						onDescriptionChange={setWelcomeDescription}
						onEyebrowChange={setWelcomeEyebrow}
						onTitleChange={setWelcomeTitle}
						title={welcomeTitle}
					/>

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
								<span
									aria-label={t("admin.units.whatsApp.notConnectedCompanyHint")}
									className="size-2.5 shrink-0 rounded-full bg-destructive"
									role="img"
								/>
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
