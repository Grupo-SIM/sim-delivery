import type { GetCompanies200 } from "@/lib/api/generated/api";
import { type Company, createdAt, companies as knownCompanies } from "../../company";
import { defineDomain, findOr404, newId, refuse, type Wire } from "../domain";

export type PlatformCompany = Wire<GetCompanies200[number]>;

export function makeCompany(company: Pick<Company, "domain" | "name" | "slug">): PlatformCompany {
	return {
		address: null,
		allowThemeToggle: true,
		apiUrl: `https://api.${company.domain}`,
		cnpj: null,
		cnpjSource: "UNIT",
		createdAt,
		defaultTheme: "light",
		fontDisplay: null,
		fontDisplayScale: null,
		fontDisplayUrl: null,
		fontDisplayWeight: null,
		fontFamily: null,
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
		id: company.slug,
		legalName: null,
		logoUrl: null,
		loyaltyEnabled: false,
		metaCapiToken: null,
		metaPixelId: null,
		mobileIconUrl: null,
		name: company.name,
		orderBoardStartedAt: null,
		orderStatusEmailTemplates: null,
		orderStatusWhatsAppTemplates: null,
		ownerEmail: null,
		packageName: null,
		privacyContactEmail: null,
		privacyContactPhone: null,
		receiptTemplate: null,
		simpayMerchantId: null,
		siteUrl: `https://${company.domain}`,
		slug: company.slug,
		themeColors: null,
		unitFallbackImageUrl: null,
		updatedAt: createdAt,
		welcomeDescription: null,
		welcomeEyebrow: null,
		welcomeTitle: null,
		welcomeTitleAccent: null,
		withdrawalMinimumCents: null,
		withdrawalPixKey: null,
	};
}

/** Every company of the platform; only the superAdmin reads them. */
const companies = defineDomain(
	"companies",
	() => ({
		companies: knownCompanies.map(makeCompany),
		/** Emails that already have an account. */
		takenEmails: [] as string[],
	}),
	{
		"GET /companies": (_, state) => state.companies,
		"PATCH /companies/{companyId}": ({ body, params }, state) => {
			const company = findOr404(state.companies, params.companyId!, "COMPANY_NOT_FOUND");
			if (state.companies.some(each => each !== company && each.slug === body.slug))
				return refuse(409, "SLUG_TAKEN");
			return Object.assign(company, body);
		},
		"PATCH /companies/{companyId}/withdrawal-settings": ({ body, params }, state) => {
			const company = findOr404(state.companies, params.companyId!, "COMPANY_NOT_FOUND");
			Object.assign(company, {
				cnpj: body.cnpj ?? null,
				cnpjSource: body.cnpjSource,
				withdrawalMinimumCents: body.minimumCents,
				withdrawalPixKey: body.pixKey?.trim() || null,
			});
			return {
				cnpj: company.cnpj,
				cnpjSource: company.cnpjSource,
				minimumCents: company.withdrawalMinimumCents,
				pixKey: company.withdrawalPixKey,
				simpayMerchantId: company.simpayMerchantId,
			};
		},
		"POST /companies": ({ body }, state) => {
			if (state.companies.some(company => company.slug === body.slug)) return refuse(409, "SLUG_TAKEN");
			const company = {
				...makeCompany({ ...body, domain: `${body.slug}.test` }),
				apiUrl: null,
				id: newId("company"),
				siteUrl: null,
			};
			state.companies.unshift(company);
			return company;
		},
		"POST /companies/{companyId}/owner": ({ body, params }, state) => {
			const company = findOr404(state.companies, params.companyId!, "COMPANY_NOT_FOUND");
			if (state.takenEmails.includes(body.email)) return refuse(409, "EMAIL_TAKEN");
			state.takenEmails.push(body.email);
			return {
				createdAt,
				email: body.email,
				id: newId("owner"),
				name: company.name,
				role: "owner",
				unitIds: [],
			};
		},
	},
);
export default companies;
