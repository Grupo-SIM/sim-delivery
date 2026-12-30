import { t } from "elysia";

export const GetBrandingQuery = t.Object({
	slug: t.Optional(t.String({ minLength: 1 })),
});
export type GetBrandingQuery = typeof GetBrandingQuery.static;

const HexColor = t.String({ pattern: "^#[0-9a-fA-F]{6}$" });

/** A brand field that can be cleared by sending null or an empty string. */
const ClearableUri = t.Optional(
	t.Union([t.String({ format: "uri", maxLength: 1000 }), t.Literal(""), t.Null()]),
);
const ClearableEmail = t.Optional(
	t.Union([t.String({ format: "email", maxLength: 320 }), t.Literal(""), t.Null()]),
);

const ThemeColorSet = t.Object({
	accent: HexColor,
	accentForeground: HexColor,
	background: HexColor,
	border: HexColor,
	card: HexColor,
	cardForeground: HexColor,
	destructive: HexColor,
	foreground: HexColor,
	input: HexColor,
	muted: HexColor,
	mutedForeground: HexColor,
	popover: HexColor,
	popoverForeground: HexColor,
	primary: HexColor,
	primaryForeground: HexColor,
	ring: HexColor,
	secondary: HexColor,
	secondaryForeground: HexColor,
	success: HexColor,
	surfaceSunken: HexColor,
	warning: HexColor,
});

export const ThemeColors = t.Object({ dark: ThemeColorSet, light: ThemeColorSet });
export type ThemeColors = typeof ThemeColors.static;

export const WhatsAppAttachment = t.Object({
	filename: t.String({ maxLength: 255, minLength: 1 }),
	mimeType: t.Union([
		t.Literal("application/pdf"),
		t.Literal("image/jpeg"),
		t.Literal("image/png"),
		t.Literal("image/webp"),
	]),
	url: t.String({ format: "uri", maxLength: 1000 }),
});
export type WhatsAppAttachment = typeof WhatsAppAttachment.static;

export const OrderStatusWhatsAppTemplate = t.Object({
	attachments: t.Optional(t.Array(WhatsAppAttachment, { maxItems: 3 })),
	message: t.Optional(t.String({ maxLength: 1000 })),
});
export type OrderStatusWhatsAppTemplate = typeof OrderStatusWhatsAppTemplate.static;

export const OrderStatusWhatsAppTemplates = t.Object({
	cancelado: t.Optional(OrderStatusWhatsAppTemplate),
	em_preparo: t.Optional(OrderStatusWhatsAppTemplate),
	entregue: t.Optional(OrderStatusWhatsAppTemplate),
	pronto: t.Optional(OrderStatusWhatsAppTemplate),
	reajuste_prazo: t.Optional(OrderStatusWhatsAppTemplate),
	recebido: t.Optional(OrderStatusWhatsAppTemplate),
	retirado: t.Optional(OrderStatusWhatsAppTemplate),
	saiu_para_entrega: t.Optional(OrderStatusWhatsAppTemplate),
});
export type OrderStatusWhatsAppTemplates = typeof OrderStatusWhatsAppTemplates.static;

export const OrderStatusEmailTemplate = t.Object({
	message: t.Optional(t.String({ maxLength: 1000 })),
	subtitle: t.Optional(t.String({ maxLength: 200 })),
	title: t.Optional(t.String({ maxLength: 200 })),
});
export type OrderStatusEmailTemplate = typeof OrderStatusEmailTemplate.static;

export const OrderStatusEmailTemplates = t.Object({
	cancelado: t.Optional(OrderStatusEmailTemplate),
	em_preparo: t.Optional(OrderStatusEmailTemplate),
	entregue: t.Optional(OrderStatusEmailTemplate),
	pronto: t.Optional(OrderStatusEmailTemplate),
	reajuste_prazo: t.Optional(OrderStatusEmailTemplate),
	recebido: t.Optional(OrderStatusEmailTemplate),
	retirado: t.Optional(OrderStatusEmailTemplate),
	saiu_para_entrega: t.Optional(OrderStatusEmailTemplate),
});
export type OrderStatusEmailTemplates = typeof OrderStatusEmailTemplates.static;

export const ThemeMode = t.Union([t.Literal("dark"), t.Literal("light")]);
export type ThemeMode = typeof ThemeMode.static;

export const UpdateBrandingBody = t.Object({
	address: t.Optional(t.String({ maxLength: 500 })),
	allowThemeToggle: t.Optional(t.Boolean()),
	cnpj: t.Optional(t.String({ maxLength: 500 })),
	defaultTheme: t.Optional(ThemeMode),
	fontDisplay: t.Optional(t.String({ maxLength: 100 })),
	fontDisplayScale: t.Optional(t.Union([t.Integer({ maximum: 200, minimum: 50 }), t.Null()])),
	fontDisplayUrl: t.Optional(t.String({ format: "uri", maxLength: 1000 })),
	fontDisplayWeight: t.Optional(t.Union([t.Integer({ maximum: 900, minimum: 100 }), t.Null()])),
	fontFamily: t.Optional(t.String({ maxLength: 100 })),
	fontFamilyScale: t.Optional(t.Union([t.Integer({ maximum: 200, minimum: 50 }), t.Null()])),
	fontFamilyUrl: t.Optional(t.String({ format: "uri", maxLength: 1000 })),
	fontFamilyWeight: t.Optional(t.Union([t.Integer({ maximum: 900, minimum: 100 }), t.Null()])),
	footerFacebookUrl: ClearableUri,
	footerInstagramUrl: ClearableUri,
	footerPaymentMethods: t.Optional(t.Array(t.String({ maxLength: 100 }), { maxItems: 10 })),
	footerSupportEmail: ClearableEmail,
	footerText: t.Optional(t.String({ maxLength: 500 })),
	footerWhatsApp: t.Optional(t.String({ maxLength: 30 })),
	ga4Id: t.Optional(t.String({ maxLength: 50 })),
	gtmId: t.Optional(t.String({ maxLength: 50 })),
	legalName: t.Optional(t.String({ maxLength: 500 })),
	logoUrl: ClearableUri,
	loyaltyEnabled: t.Optional(t.Boolean()),
	metaCapiToken: t.Optional(t.String({ maxLength: 4096 })),
	metaPixelId: t.Optional(t.String({ maxLength: 50 })),
	mobileIconUrl: ClearableUri,
	orderStatusEmailTemplates: t.Optional(OrderStatusEmailTemplates),
	orderStatusWhatsAppTemplates: t.Optional(OrderStatusWhatsAppTemplates),
	privacyContactEmail: t.Optional(t.String({ maxLength: 500 })),
	privacyContactPhone: t.Optional(t.String({ maxLength: 500 })),
	themeColors: t.Optional(ThemeColors),
	unitFallbackImageUrl: t.Optional(t.String({ format: "uri", maxLength: 1000 })),
	welcomeDescription: t.Optional(t.String({ maxLength: 500 })),

	welcomeEyebrow: t.Optional(t.String({ maxLength: 100 })),
	welcomeTitle: t.Optional(t.String({ maxLength: 100 })),
	welcomeTitleAccent: t.Optional(t.String({ maxLength: 100 })),
});
export type UpdateBrandingBody = typeof UpdateBrandingBody.static;

export const UpdateBrandingDTO = t.Object({
	...UpdateBrandingBody.properties,
	companyId: t.String(),
});
export type UpdateBrandingDTO = typeof UpdateBrandingDTO.static;
