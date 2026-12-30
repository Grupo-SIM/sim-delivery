import { DomainError } from "@/shared/errors";
import { PaymentProviderError } from "@/shared/infra/paymentProviderError";
import {
	type SimpayClient,
	type SimpayMerchantScope,
	type SimpayWithdrawal,
	type SimpayWithdrawalDocument,
	simpayIntegrationKey,
} from "@/shared/infra/simpay";
import type { PrismaInstance } from "@/shared/infra/sql";
import { hasFinancialDocument } from "@/shared/resolve-cnpj";
import type { LocalWithdrawalStatus } from "./dtos";
import { WithdrawalErrors } from "./errors";

const providerStatuses = new Set(["PENDING", "APPROVED", "COMPLETED", "REJECTED"]);
const localStatuses = new Set<LocalWithdrawalStatus>([
	"submitting",
	"PENDING",
	"APPROVED",
	"COMPLETED",
	"REJECTED",
]);
const terminalStatuses = new Set(["COMPLETED", "REJECTED"]);
/** Statuses in which the withdrawal was paid, so a receipt may exist. */
const paidStatuses = new Set(["APPROVED", "COMPLETED"]);

export class WithdrawalService {
	constructor(
		private readonly prisma: PrismaInstance,
		private readonly simpay: SimpayClient,
	) {}

	private async company(companyId: string) {
		const company = await this.prisma.company.findUnique({ where: { id: companyId } });
		if (!company || !hasFinancialDocument(company))
			throw new DomainError(WithdrawalErrors.WITHDRAWAL_MERCHANT_NOT_CONFIGURED);
		return company;
	}

	private merchant(company: { id: string; slug: string }): SimpayMerchantScope {
		return { externalMerchantId: company.id, integrationKey: simpayIntegrationKey(company.slug) };
	}

	/**
	 * Withdrawal targets. With the `UNIT` source every unit is its own target (its balance is what its orders earned under the
	 * unit CNPJ; units without one are incomplete and are not targets); with `COMPANY` the company is the only target.
	 */
	private async documentOptions(company: { cnpj: string | null; id: string; cnpjSource: string }) {
		const fromCompany = company.cnpj
			? [{ cnpj: company.cnpj, label: "Empresa", unitId: null as string | null }]
			: [];
		if (company.cnpjSource === "COMPANY") return fromCompany;
		const units = await this.prisma.unit.findMany({
			orderBy: { name: "asc" },
			select: { cnpj: true, id: true, name: true },
			where: { companyId: company.id },
		});
		const fromUnits = units.flatMap(unit => {
			const cnpj = unit.cnpj?.trim() || null;
			return cnpj ? [{ cnpj, label: unit.name, unitId: unit.id as string | null }] : [];
		});
		return units.length ? fromUnits : fromCompany;
	}

	/**
	 * History sent to the provider without any document can only be assigned to the company document while it is the
	 * sole withdrawal document; with several documents it is ambiguous and would be debited from the wrong unit.
	 */
	private document(
		company: { cnpj: string | null },
		cnpj: string,
		documentCount: number,
	): SimpayWithdrawalDocument {
		return { includeUnattributed: cnpj === company.cnpj && documentCount === 1, value: cnpj };
	}

	/**
	 * Restricts permitted units to the admin's chosen unit. A company-level wallet (`COMPANY` source) cannot be split by unit,
	 * so the choice only applies while units are withdrawal targets.
	 */
	private selectUnit(company: { cnpjSource: string }, scopeUnitIds?: string[], selectedUnitId?: string) {
		if (!selectedUnitId || company.cnpjSource === "COMPANY") return scopeUnitIds;
		return [selectedUnitId];
	}

	async summary(companyId: string, permittedUnitIds?: string[], selectedUnitId?: string) {
		const company = await this.prisma.company.findUnique({ where: { id: companyId } });
		if (!company || !hasFinancialDocument(company)) {
			return {
				availableBalanceCents: 0,
				blockReason: "MERCHANT_NOT_CONFIGURED",
				canRequest: false,
				configured: false,
				documents: [],
				feePolicy: { fixedCents: 0, percentBasisPoints: 0 },
				minimumCents: company?.withdrawalMinimumCents ?? null,
				pixKey: company?.withdrawalPixKey ?? null,
				processingCount: 0,
				processingGrossCents: 0,
			};
		}
		const scopeUnitIds = this.selectUnit(company, permittedUnitIds, selectedUnitId);
		try {
			const merchant = this.merchant(company);
			const summary = await this.simpay.getWithdrawalSummary(merchant);
			const options = await this.documentOptions(company);
			// Each CNPJ has its own balance (units sharing a CNPJ share it); a company-only target is the whole wallet.
			const unitTargets = options.some(option => option.unitId !== null);
			const cnpjs = [...new Set(options.map(option => option.cnpj))];
			const balances = new Map(
				await Promise.all(
					cnpjs.map(async cnpj => {
						const own = unitTargets
							? await this.simpay.getWithdrawalSummary(merchant, this.document(company, cnpj, cnpjs.length))
							: summary;
						return [cnpj, own] as const;
					}),
				),
			);
			const documents = options
				.filter(option => !scopeUnitIds || (option.unitId !== null && scopeUnitIds.includes(option.unitId)))
				.map(option => ({
					...option,
					availableBalanceCents: balances.get(option.cnpj)!.availableBalanceCents,
					canRequest: balances.get(option.cnpj)!.canRequest,
				}));
			// A scoped caller must not learn the company-wide balance: sum only its own distinct documents.
			const scopedBalanceCents = [
				...new Map(documents.map(document => [document.cnpj, document.availableBalanceCents])).values(),
			].reduce((sum, cents) => sum + cents, 0);
			// Provider counts APPROVED as processing; PENDING and APPROVED are still in progress.
			const processing = await this.prisma.withdrawal.aggregate({
				_count: true,
				_sum: { grossAmountCents: true },
				where: {
					companyId,
					status: { in: ["PENDING", "APPROVED"] },
					...(scopeUnitIds ? { unitId: { in: scopeUnitIds } } : {}),
				},
			});
			return {
				...summary,
				...(unitTargets || scopeUnitIds ? { availableBalanceCents: scopedBalanceCents } : {}),
				canRequest: documents.some(document => document.canRequest),
				configured: true,
				documents,
				minimumCents: company.withdrawalMinimumCents,
				pixKey: company.withdrawalPixKey,
				processingCount: processing._count,
				processingGrossCents: processing._sum.grossAmountCents ?? 0,
			};
		} catch (error) {
			console.error(`Failed to load withdrawal summary for company ${companyId}`, error);
			throw new DomainError(WithdrawalErrors.WITHDRAWAL_PROVIDER_ERROR);
		}
	}

	async quote(companyId: string, grossAmountCents: number) {
		const company = await this.company(companyId);
		this.validateAmount(company.withdrawalMinimumCents, grossAmountCents);
		try {
			return await this.simpay.quoteWithdrawal(this.merchant(company), grossAmountCents);
		} catch (error) {
			console.error(`Failed to quote withdrawal for company ${companyId}`, error);
			throw new DomainError(WithdrawalErrors.WITHDRAWAL_PROVIDER_ERROR);
		}
	}

	/** The Pix key is always the CNPJ of the company or of the chosen unit, and the withdrawal draws on that document's balance. */
	async request(companyId: string, userId: string, grossAmountCents: number, unitId: string | null = null) {
		const company = await this.company(companyId);
		this.validateAmount(company.withdrawalMinimumCents, grossAmountCents);
		const perUnit = company.cnpjSource !== "COMPANY";
		const unit =
			perUnit && unitId
				? await this.prisma.unit.findFirst({
						select: { cnpj: true, id: true, name: true },
						where: { companyId, id: unitId },
					})
				: null;
		if (perUnit && unitId && !unit) throw new DomainError(WithdrawalErrors.WITHDRAWAL_INVALID_CNPJ);
		// With per-unit withdrawals the money belongs to a unit: a company-wide request is only valid while it has no units.
		if (
			perUnit &&
			!unitId &&
			(await this.prisma.unit.findFirst({ select: { id: true }, where: { companyId } }))
		)
			throw new DomainError(WithdrawalErrors.WITHDRAWAL_INVALID_CNPJ);
		const cnpj = unit ? unit.cnpj?.trim() || null : company.cnpj;
		if (!cnpj) throw new DomainError(WithdrawalErrors.WITHDRAWAL_INVALID_CNPJ);
		const pixKey = cnpj;
		const documentCount = new Set((await this.documentOptions(company)).map(option => option.cnpj)).size;
		const local = await this.prisma.withdrawal.create({
			data: { cnpj, companyId, grossAmountCents, pixKey, requestedById: userId, unitId: unit?.id ?? null },
		});
		try {
			const provider = await this.simpay.requestWithdrawal(this.merchant(company), {
				document: this.document(company, cnpj, documentCount),
				grossAmountCents,
				pixKey,
				requestId: local.id,
			});
			const updated = await this.applyProvider(local.id, provider);
			return this.serialize(updated, unit?.name ?? null, provider.receiptAvailable);
		} catch (error) {
			const definitiveRefusal =
				error instanceof PaymentProviderError &&
				error.status !== undefined &&
				error.status >= 400 &&
				error.status < 500 &&
				error.status !== 408 &&
				error.status !== 429;
			if (definitiveRefusal) {
				// SimIntPay definitively refused the request: settle the local mirror as rejected.
				await this.prisma.$transaction(async tx => {
					await tx.withdrawalStatusEvent.upsert({
						create: {
							fromStatus: "submitting",
							payload: { status: "REJECTED" },
							providerEventId: `immediate-rejection:${local.id}`,
							toStatus: "REJECTED",
							withdrawalId: local.id,
						},
						update: {},
						where: { providerEventId: `immediate-rejection:${local.id}` },
					});
					await tx.withdrawal.update({
						data: {
							rejectionReason: error.message,
							status: "REJECTED",
						},
						where: { id: local.id },
					});
				});
			} else {
				// Keep the request recoverable: the provider may have persisted it before a
				// network failure. Its local id remains the provider idempotency key and the
				// next history poll reconciles the authoritative status.
				await this.prisma.withdrawal.update({
					data: { rejectionReason: error instanceof Error ? error.message : String(error) },
					where: { id: local.id },
				});
			}
			console.error(`Failed to request withdrawal ${local.id}`, error);
			throw new DomainError(WithdrawalErrors.WITHDRAWAL_PROVIDER_ERROR);
		}
	}

	async list(
		companyId: string,
		page: number,
		pageSize: number,
		permittedUnitIds?: string[],
		selectedUnitId?: string,
	) {
		const company = await this.company(companyId);
		const scopeUnitIds = this.selectUnit(company, permittedUnitIds, selectedUnitId);
		const merchant = this.merchant(company);
		const receipts = new Map<string, boolean>();
		let providerReachable = false;
		try {
			const provider = await this.simpay.listWithdrawals(merchant, page, pageSize);
			providerReachable = true;
			for (const item of provider.items) receipts.set(item.id, item.receiptAvailable);
			for (const item of provider.items) await this.upsertProvider(companyId, item);
		} catch {
			// Local mirror stays readable during a transient provider outage.
		}
		const where = { companyId, ...(scopeUnitIds ? { unitId: { in: scopeUnitIds } } : {}) };
		const [totalItems, items] = await Promise.all([
			this.prisma.withdrawal.count({ where }),
			this.prisma.withdrawal.findMany({
				orderBy: { createdAt: "desc" },
				skip: (page - 1) * pageSize,
				take: pageSize,
				where,
			}),
		]);
		const unitNames = await this.unitNames(companyId, items);
		// A unit filter shifts local pages away from the provider's: ask for the paid rows its page did not cover.
		if (providerReachable) {
			await Promise.all(
				items.map(async ({ externalWithdrawalId, status }) => {
					if (!externalWithdrawalId || receipts.has(externalWithdrawalId) || !paidStatuses.has(status))
						return;
					const provider = await this.simpay.getWithdrawal(merchant, externalWithdrawalId).catch(() => null);
					if (provider) receipts.set(externalWithdrawalId, provider.receiptAvailable);
				}),
			);
		}
		return {
			items: items.map(item =>
				this.serialize(
					item,
					unitNames.get(item.unitId ?? "") ?? null,
					receipts.get(item.externalWithdrawalId ?? ""),
				),
			),
			meta: { page, pageSize, totalItems, totalPages: Math.max(1, Math.ceil(totalItems / pageSize)) },
		};
	}

	async get(companyId: string, id: string, scopeUnitIds?: string[]) {
		const company = await this.company(companyId);
		const item = await this.prisma.withdrawal.findFirst({
			where: { companyId, id, ...(scopeUnitIds ? { unitId: { in: scopeUnitIds } } : {}) },
		});
		if (!item) throw new DomainError(WithdrawalErrors.WITHDRAWAL_NOT_FOUND);
		const unitName = (await this.unitNames(companyId, [item])).get(item.unitId ?? "") ?? null;
		if (item.externalWithdrawalId) {
			try {
				const provider = await this.simpay.getWithdrawal(this.merchant(company), item.externalWithdrawalId);
				const updated = await this.applyProvider(item.id, provider);
				return this.serialize(updated, unitName, provider.receiptAvailable);
			} catch {
				/* return mirror */
			}
		}
		return this.serialize(item, unitName);
	}

	/** Payment receipt SIM INT PAY stores for a withdrawal the caller may see. */
	async receipt(companyId: string, id: string, scopeUnitIds?: string[]) {
		const company = await this.company(companyId);
		const item = await this.prisma.withdrawal.findFirst({
			where: { companyId, id, ...(scopeUnitIds ? { unitId: { in: scopeUnitIds } } : {}) },
		});
		if (!item) throw new DomainError(WithdrawalErrors.WITHDRAWAL_NOT_FOUND);
		if (!item.externalWithdrawalId) throw new DomainError(WithdrawalErrors.WITHDRAWAL_RECEIPT_NOT_FOUND);
		try {
			return await this.simpay.getWithdrawalReceipt(this.merchant(company), item.externalWithdrawalId);
		} catch (error) {
			if (error instanceof PaymentProviderError && error.status === 404)
				throw new DomainError(WithdrawalErrors.WITHDRAWAL_RECEIPT_NOT_FOUND);
			console.error(`Failed to download withdrawal receipt ${id}`, error);
			throw new DomainError(WithdrawalErrors.WITHDRAWAL_PROVIDER_ERROR);
		}
	}

	async webhook(input: {
		eventId: string;
		externalMerchantId: string;
		rejectionReason: string | null;
		requestId: string | null;
		status: string;
		updatedAt: string;
		withdrawalId: string;
	}) {
		if (!providerStatuses.has(input.status)) return { ok: true };
		const local = input.requestId
			? await this.prisma.withdrawal.findFirst({
					where: { companyId: input.externalMerchantId, id: input.requestId },
				})
			: await this.prisma.withdrawal.findFirst({
					where: { companyId: input.externalMerchantId, externalWithdrawalId: input.withdrawalId },
				});
		if (!local || (local.externalWithdrawalId && local.externalWithdrawalId !== input.withdrawalId))
			return { ok: true };
		const providerUpdatedAt = new Date(input.updatedAt);
		if (Number.isNaN(providerUpdatedAt.getTime())) return { ok: true };
		await this.prisma.$transaction(async tx => {
			// SimIntPay may repeat an event before the first answer: each one waits here and sees what the others left.
			await tx.$executeRaw`SELECT 1 FROM "withdrawal" WHERE "id" = ${local.id} FOR UPDATE`;
			const current = await tx.withdrawal.findUniqueOrThrow({ where: { id: local.id } });
			if (current.providerUpdatedAt && providerUpdatedAt < current.providerUpdatedAt) return;
			if (terminalStatuses.has(current.status) && current.status !== input.status) return;
			await tx.withdrawalStatusEvent.upsert({
				create: {
					fromStatus: current.status,
					payload: input,
					providerEventId: input.eventId,
					toStatus: input.status,
					withdrawalId: local.id,
				},
				update: {},
				where: { providerEventId: input.eventId },
			});
			await tx.withdrawal.update({
				data: {
					externalWithdrawalId: input.withdrawalId,
					providerUpdatedAt,
					rejectionReason: input.rejectionReason,
					status: input.status,
				},
				where: { id: local.id },
			});
		});
		return { ok: true };
	}

	private validateAmount(minimumCents: number | null, grossAmountCents: number) {
		if (!Number.isInteger(grossAmountCents) || grossAmountCents <= 0)
			throw new DomainError(WithdrawalErrors.WITHDRAWAL_INVALID_AMOUNT);
		if (minimumCents !== null && grossAmountCents < minimumCents)
			throw new DomainError(WithdrawalErrors.WITHDRAWAL_AMOUNT_BELOW_MINIMUM);
	}

	private async applyProvider(localId: string, provider: SimpayWithdrawal) {
		return this.prisma.withdrawal.update({
			data: {
				externalWithdrawalId: provider.id,
				feeCents: provider.feeCents,
				netAmountCents: provider.netAmountCents,
				providerCreatedAt: new Date(provider.createdAt),
				providerUpdatedAt: new Date(provider.updatedAt),
				rejectionReason: provider.rejectionReason,
				status: provider.status,
			},
			where: { id: localId },
		});
	}

	private async upsertProvider(companyId: string, provider: SimpayWithdrawal) {
		const local = provider.requestId
			? await this.prisma.withdrawal.findUnique({ where: { id: provider.requestId } })
			: null;
		if (local?.companyId === companyId) return this.applyProvider(local.id, provider);
		return null;
	}

	/** Names of the units the given withdrawals belong to, by unit id. */
	private async unitNames(companyId: string, items: { unitId: string | null }[]) {
		const ids = [...new Set(items.flatMap(item => item.unitId ?? []))];
		if (!ids.length) return new Map<string, string>();
		const units = await this.prisma.unit.findMany({
			select: { id: true, name: true },
			where: { companyId, id: { in: ids } },
		});
		return new Map(units.map(unit => [unit.id, unit.name]));
	}

	private serialize(
		item: {
			cnpj: string | null;
			createdAt: Date;
			externalWithdrawalId: string | null;
			feeCents: number;
			grossAmountCents: number;
			id: string;
			netAmountCents: number;
			pixKey: string;
			rejectionReason: string | null;
			status: string;
			unitId: string | null;
			updatedAt: Date;
		},
		unitName: string | null,
		receiptAvailable = false,
	) {
		const status = localStatuses.has(item.status as LocalWithdrawalStatus)
			? (item.status as LocalWithdrawalStatus)
			: "submitting";
		return {
			cnpj: item.cnpj,
			createdAt: item.createdAt,
			externalWithdrawalId: item.externalWithdrawalId,
			feeCents: item.feeCents,
			grossAmountCents: item.grossAmountCents,
			id: item.id,
			netAmountCents: item.netAmountCents,
			pixKey: item.pixKey,
			receiptAvailable,
			rejectionReason: item.rejectionReason,
			status,
			unitId: item.unitId,
			unitName,
			updatedAt: item.updatedAt,
		};
	}
}
