import type {
	GetPlatformFees200,
	GetPlatformFeesByCompanyByCompanyId200,
	GetPlatformFeesByCompanyDefaults200,
} from "@/lib/api/generated/api";
import { createdAt } from "../../company";
import { defineDomain, findOr404, newId, removeById, type Wire } from "../domain";
import companies from "./companies";

export type PlatformFee = Wire<GetPlatformFees200[number]>;
export type CompanyFees = Wire<GetPlatformFeesByCompanyByCompanyId200>;
type Defaults = Wire<GetPlatformFeesByCompanyDefaults200>;
interface Association {
	active: boolean;
	fixedOverride?: number | null;
	percentageOverride?: number | null;
}

/** 4% per product, at checkout only. Percentages are in hundredths and fixed values in cents. */
export function makeFee(changes: Partial<PlatformFee> = {}): PlatformFee {
	return {
		active: true,
		applicationScope: "product",
		companyOverrideCount: 0,
		createdAt,
		displayMode: "checkout_only",
		fixedValue: 0,
		id: "fee",
		name: "Taxa de serviço",
		percentageValue: 400,
		updatedAt: createdAt,
		...changes,
	};
}

/** What the acquirer charges: Pix 1% and credit card 3% + R$ 0,50. */
const costs: Defaults["costs"] = [
	{ channel: "ONLINE", fixedCents: 0, installments: 1, method: "PIX", ratePpm: 10_000 },
	{ channel: "ONLINE", fixedCents: 50, installments: 1, method: "CREDIT_CARD", ratePpm: 30_000 },
];
const noTotals = () => ({
	order: { fixedValue: 0, percentageValue: 0 },
	product: { fixedValue: 0, percentageValue: 0 },
});

/** Seller fees equal to the global ones, which cover the cost. */
export function makeCompanyFees(changes: Partial<CompanyFees> = {}): CompanyFees {
	return {
		buyerFeeOverride: null,
		buyerFees: [],
		coverage: costs.map(({ fixedCents, installments, method, ratePpm }) => ({
			cost: { fixedCents, ratePpm },
			covered: { fixedCents, ratePpm },
			fixedShortfallCents: 0,
			installments,
			method,
			rateShortfallPpm: 0,
		})),
		disabledLanes: [],
		effectiveTotals: noTotals(),
		mode: "SIMINTPAY_ONLY",
		seller: { lanes: structuredClone(costs), version: "1" },
		underCovered: false,
		...changes,
	};
}

const platformFees = defineDomain(
	"platform-fees",
	() => ({
		/** What each company changed, as `<fee id>/<company id>`; everything else is inherited. */
		associations: {} as Record<string, Association>,
		/** By company id. */
		companyFees: {} as Record<string, CompanyFees>,
		defaults: { costs, lanes: costs } as Defaults,
		fees: [makeFee()],
		underCoveredCompanies: [] as string[],
	}),
	{
		"DELETE /platform-fees/{feeId}": ({ params }, state) => {
			findOr404(state.fees, params.feeId!, "PLATFORM_FEE_NOT_FOUND");
			removeById(state.fees, params.feeId!);
			return { ok: true };
		},
		"DELETE /platform-fees/{feeId}/companies/{companyId}": ({ params }, state) => {
			delete state.associations[`${params.feeId}/${params.companyId}`];
			return { ok: true };
		},
		"GET /platform-fees": (_, state) => state.fees,
		"GET /platform-fees/{feeId}/companies": ({ params }, state, context) => {
			const fee = findOr404(state.fees, params.feeId!, "PLATFORM_FEE_NOT_FOUND");
			return context.state(companies).companies.map(company => {
				const own = state.associations[`${fee.id}/${company.id}`];
				return {
					active: own?.active ?? fee.active,
					companyId: company.id,
					companyName: company.name,
					effectiveFixed: own?.fixedOverride ?? fee.fixedValue,
					effectivePercentage: own?.percentageOverride ?? fee.percentageValue,
					fixedOverride: own?.fixedOverride ?? null,
					inherited: !own,
					percentageOverride: own?.percentageOverride ?? null,
				};
			});
		},
		"GET /platform-fees/by-company-defaults": (_, state) => state.defaults,
		"GET /platform-fees/by-company/{companyId}": ({ params }, state) => {
			state.companyFees[params.companyId!] ??= makeCompanyFees();
			return state.companyFees[params.companyId!];
		},
		"GET /platform-fees/under-covered-companies": (_, state) => state.underCoveredCompanies,
		"PATCH /platform-fees/{feeId}": ({ body, params }, state) =>
			Object.assign(findOr404(state.fees, params.feeId!, "PLATFORM_FEE_NOT_FOUND"), body),
		"POST /platform-fees": ({ body }, state) => {
			const fee = makeFee({ ...body, id: newId("fee") });
			state.fees.unshift(fee);
			return fee;
		},
		"PUT /platform-fees/{feeId}/companies/{companyId}": ({ body, params }, state) => {
			state.associations[`${params.feeId}/${params.companyId}`] = body;
			return { ok: true };
		},
		"PUT /platform-fees/by-company/{companyId}": ({ body, params }, state) => {
			const fees = state.companyFees[params.companyId!] ?? makeCompanyFees();
			state.companyFees[params.companyId!] = fees;
			if (body.releaseBuyerFeeOverride) fees.buyerFeeOverride = null;
			if (body.disabledLanes) fees.disabledLanes = body.disabledLanes;
			if (body.mode) fees.mode = body.mode;
			if (body.seller) fees.seller = { lanes: body.seller.lanes, version: `${body.seller.version}+` };
			return fees;
		},
	},
);
export default platformFees;
