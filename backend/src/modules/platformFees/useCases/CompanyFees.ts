import { DomainError } from "@/shared/errors";
import { type SimpayClient, type SimpayCompanyFees, simpay } from "@/shared/infra/simpay";
import type { PrismaInstance } from "@/shared/infra/sql";
import {
	acknowledgeBuyerFees,
	buyerFeeOwnership,
	releaseBuyerFeeOverride,
	withBuyerFeeLock,
} from "../buyerFeeProvenance";
import { resolveBuyerFeeTotals } from "../buyerFeeSync";
import { sumBuyerFeeTotals } from "../buyerFeeTotals";
import { invalidateCompanyFeeMode, rememberCompanyFeeMode } from "../companyFeeMode";
import type { CompanyFeeDefaultsReturn, CompanyFeesReturn, UpdateCompanyFeesBody } from "../dtos";
import { listCompanySurcharges } from "../effectiveFees";
import { PlatformFeeErrors } from "../errors";
import { evaluateCoverage, hasShortfall, totalsComponents } from "../feeCoverage";
import { undoAssociationsWhileOverridden } from "../overrideAssociations";

export class CompanyFees {
	constructor(
		private readonly prisma: PrismaInstance,
		private readonly provider: Pick<SimpayClient, "companyFees" | "saveCompanyFees"> = simpay,
		private readonly defaultsProvider: Pick<SimpayClient, "feeDefaults"> = simpay,
	) {}

	/** Global SimIntPay fees and acquirer cost, so the admin sees what an empty override falls back to. */
	defaults(): Promise<CompanyFeeDefaultsReturn> {
		return this.defaultsProvider.feeDefaults();
	}

	/** Ids of companies whose effective fees do not cover acquirer cost (including none configured). Unreachable ones are skipped. */
	async underCoveredCompanyIds(): Promise<string[]> {
		const companies = await this.prisma.company.findMany({ select: { id: true } });
		const flagged = await Promise.all(
			companies.map(async ({ id }) => {
				try {
					const provider = await this.provider.companyFees(id);
					if (!provider.additiveFees) return null;
					const coverage = evaluateCoverage({
						costs: provider.costs,
						disabledLanes: provider.disabledLanes,
						mode: provider.mode,
						sellerFees: provider.lanes,
						surcharges: totalsComponents(provider.additiveFees.effective),
					});
					return hasShortfall(coverage) ? id : null;
				} catch {
					return null;
				}
			}),
		);
		return flagged.filter((id): id is string => id !== null);
	}

	async get(companyId: string): Promise<CompanyFeesReturn> {
		return withBuyerFeeLock(this.prisma, companyId, async tx => {
			const provider = await this.provider.companyFees(companyId);
			rememberCompanyFeeMode(companyId, provider);
			return new CompanyFees(tx, this.provider, this.defaultsProvider).build(companyId, provider);
		});
	}

	/** SimIntPay owns the mode and its fees; Delivery only forwards the edit; SimIntPay validates it against acquirer cost. */
	async update(companyId: string, input: UpdateCompanyFeesBody): Promise<CompanyFeesReturn> {
		return withBuyerFeeLock(this.prisma, companyId, tx =>
			new CompanyFees(tx, this.provider, this.defaultsProvider).updateLocked(companyId, input),
		);
	}

	private async updateLocked(companyId: string, input: UpdateCompanyFeesBody): Promise<CompanyFeesReturn> {
		const current = await this.provider.companyFees(companyId);
		let ownership = await buyerFeeOwnership(this.prisma, companyId, current.additiveFees);
		if (input.releaseBuyerFeeOverride && ownership.overridden && current.additiveFees) {
			await releaseBuyerFeeOverride(this.prisma, companyId, current.additiveFees.revision);
			ownership = await buyerFeeOwnership(this.prisma, companyId, current.additiveFees);
		}
		const disabledLanes = input.disabledLanes ?? current.disabledLanes;
		let provider: SimpayCompanyFees = { ...current, disabledLanes, mode: input.mode ?? current.mode };
		if (
			input.releaseBuyerFeeOverride ||
			input.seller ||
			input.disabledLanes ||
			provider.mode !== current.mode
		) {
			const validatesCoverage = Boolean(
				input.seller || input.disabledLanes || (input.mode !== undefined && input.mode !== current.mode),
			);
			if (validatesCoverage) {
				const prospectiveTotals = ownership.overridden
					? current.additiveFees!.effective
					: await resolveBuyerFeeTotals(this.prisma, companyId);
				const prospectiveCoverage = evaluateCoverage({
					costs: current.costs,
					disabledLanes,
					mode: provider.mode,
					sellerFees: input.seller?.lanes ?? current.lanes,
					surcharges: totalsComponents(prospectiveTotals),
				});
				if (hasShortfall(prospectiveCoverage))
					throw new DomainError(PlatformFeeErrors.FEES_BELOW_ACQUIRER_COST);
			}
			invalidateCompanyFeeMode(companyId);
			provider = await this.provider.saveCompanyFees(companyId, {
				// Delivery's total never touches a SimIntPay override; while one is active nothing is pushed over it.
				additiveFees: ownership.overridden ? undefined : await resolveBuyerFeeTotals(this.prisma, companyId),
				additiveRevision: ownership.overridden ? undefined : current.additiveFees!.revision,
				disabledLanes,
				lanes: input.seller?.lanes ?? [],
				mode: provider.mode,
				version: input.seller?.version ?? current.version,
			});
			if (!ownership.overridden)
				await acknowledgeBuyerFees(
					this.prisma,
					companyId,
					ownership.revision,
					provider.additiveFees!.revision,
				);
			rememberCompanyFeeMode(companyId, provider);
		}
		return this.build(companyId, provider);
	}

	private async build(companyId: string, provider: SimpayCompanyFees): Promise<CompanyFeesReturn> {
		if (!provider.additiveFees)
			throw new Error("SimIntPay buyer fee contract unavailable; refusing to infer zero rates");
		const mode = provider.mode;
		const { overridden, protected: protectedState } = await buyerFeeOwnership(
			this.prisma,
			companyId,
			provider.additiveFees,
		);
		if (overridden && !protectedState) await undoAssociationsWhileOverridden(this.prisma, companyId, true);
		// The seller is charged SimIntPay's effective total; the named list is only meaningful without an override.
		const surcharges = overridden ? [] : await listCompanySurcharges(this.prisma, companyId);
		const effective = provider.additiveFees?.effective ?? sumBuyerFeeTotals(surcharges);
		const coverage = evaluateCoverage({
			costs: provider.costs,
			disabledLanes: provider.disabledLanes,
			mode,
			sellerFees: provider.lanes,
			surcharges: totalsComponents(effective),
		});
		return {
			buyerFeeOverride: overridden ? provider.additiveFees!.effective : null,
			buyerFees: mode === "SIMINTPAY_ONLY" || overridden ? [] : surcharges,
			coverage,
			disabledLanes: provider.disabledLanes ?? [],
			effectiveTotals: effective,
			mode,
			seller: { lanes: provider.lanes, version: provider.version },
			underCovered: hasShortfall(coverage),
		};
	}
}
