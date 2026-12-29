import { beforeEach, describe, expect, test } from "bun:test";
import { ReconcileSimpayPayments } from "../../src/modules/withdrawals/reconcile-payments";
import { WithdrawalService } from "../../src/modules/withdrawals/service";
import { PaymentProviderError } from "../../src/shared/infra/paymentProviderError";
import type {
	SimpayClient,
	SimpayMerchantScope,
	SimpayWithdrawal,
	SimpayWithdrawalDocument,
} from "../../src/shared/infra/simpay";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

/** SimIntPay's wallet: balances per document and the withdrawals it accepted, per company. */
class FakeSimpay {
	readonly balances = new Map<string, number>();
	readonly withdrawals: (SimpayWithdrawal & { companyId: string; document?: SimpayWithdrawalDocument })[] =
		[];
	readonly receipts = new Map<string, Uint8Array<ArrayBuffer>>();
	readonly reconciled: { companyId: string; dryRun: boolean; paymentIds: string[] }[] = [];
	walletCents = 100_000;
	failure: unknown;

	private guard() {
		if (this.failure) throw this.failure;
	}
	getWithdrawalSummary = async (_: SimpayMerchantScope, document?: SimpayWithdrawalDocument) => {
		this.guard();
		const cents = document ? (this.balances.get(document.value) ?? 0) : this.walletCents;
		return {
			availableBalanceCents: cents,
			blockReason: null,
			canRequest: cents > 0,
			feePolicy: { fixedCents: 350, percentBasisPoints: 0 },
			processingCount: 9,
			processingGrossCents: 999,
		};
	};
	quoteWithdrawal = async (_: SimpayMerchantScope, grossAmountCents: number) => {
		this.guard();
		return { feeCents: 350, grossAmountCents, netAmountCents: grossAmountCents - 350 };
	};
	requestWithdrawal: SimpayClient["requestWithdrawal"] = async (scope, input) => {
		this.guard();
		const at = new Date().toISOString();
		const withdrawal = {
			companyId: scope.externalMerchantId,
			createdAt: at,
			document: input.document,
			feeCents: 350,
			grossAmountCents: input.grossAmountCents,
			id: `provider-${crypto.randomUUID()}`,
			netAmountCents: input.grossAmountCents - 350,
			pixKey: input.pixKey,
			receiptAvailable: false,
			rejectionReason: null,
			requestId: input.requestId,
			status: "PENDING",
			updatedAt: at,
		};
		this.withdrawals.push(withdrawal);
		return withdrawal;
	};
	listWithdrawals: SimpayClient["listWithdrawals"] = async (scope, page, pageSize) => {
		this.guard();
		const items = this.withdrawals.filter(row => row.companyId === scope.externalMerchantId).reverse();
		return {
			items: items.slice((page - 1) * pageSize, page * pageSize),
			meta: { page, pageSize, totalItems: items.length, totalPages: 1 },
		};
	};
	getWithdrawal = async (scope: SimpayMerchantScope, id: string) => {
		this.guard();
		const found = this.withdrawals.find(row => row.id === id && row.companyId === scope.externalMerchantId);
		if (!found) throw new PaymentProviderError("Simpay", "not found", 404);
		return found;
	};
	getWithdrawalReceipt = async (_: SimpayMerchantScope, id: string) => {
		this.guard();
		const content = this.receipts.get(id);
		if (!content) throw new PaymentProviderError("Simpay", "no receipt", 404);
		return { content, contentType: "application/pdf" };
	};
	reconcilePayments = async (
		{ externalMerchantId }: SimpayMerchantScope,
		paymentIds: string[],
		dryRun: boolean,
	) => {
		this.reconciled.push({ companyId: externalMerchantId, dryRun, paymentIds });
		return { attributed: paymentIds.length, conflicts: [], creditedCents: 0, dryRun, skipped: 0 };
	};
	settle(id: string | null, status: string, data: Partial<SimpayWithdrawal> = {}) {
		Object.assign(this.withdrawals.find(row => row.id === id)!, { status, ...data });
	}
}

type Company = Awaited<ReturnType<typeof create.company>>;
let simpay: FakeSimpay;
let service: WithdrawalService;
let company: Company;
let other: Company;
let userId: string;
const stored = (id: string) => prisma.withdrawal.findUniqueOrThrow({ where: { id } });
const failing = (message: string) => ({ message });

beforeEach(async () => {
	simpay = new FakeSimpay();
	service = new WithdrawalService(prisma, simpay as unknown as SimpayClient);
	[company, other] = await Promise.all([create.company(), create.company()]);
	userId = (await create.staff(company, "owner")).id;
});

describe("wallet per unit", () => {
	let units: Awaited<ReturnType<typeof create.unit>>[];
	beforeEach(async () => {
		units = [await create.unit(company, { name: "A" }), await create.unit(company, { name: "B" })];
		await create.unit(company, { cnpj: null, name: "Incompleta" });
		simpay.balances.set(units[0]!.cnpj!, 3_000);
		simpay.balances.set(units[1]!.cnpj!, 0);
	});

	test("each complete unit is a target with the balance of its own document", async () => {
		expect(await service.summary(company.id)).toMatchObject({
			canRequest: true,
			configured: true,
			documents: [
				{ availableBalanceCents: 3_000, canRequest: true, label: "A", unitId: units[0]!.id },
				{ availableBalanceCents: 0, canRequest: false, label: "B", unitId: units[1]!.id },
			],
		});
	});

	test("someone restricted to units, or a chosen unit, sees only that balance and its pending requests", async () => {
		await service.request(company.id, userId, 1_000, units[0]!.id);
		await service.request(company.id, userId, 500, units[1]!.id);
		const done = await service.request(company.id, userId, 700, units[0]!.id);
		await prisma.withdrawal.update({ data: { status: "COMPLETED" }, where: { id: done.id } });
		expect(await service.summary(company.id)).toMatchObject({
			processingCount: 2,
			processingGrossCents: 1_500,
		});
		const { id } = units[1]!;
		for (const summary of [
			await service.summary(company.id, [id]),
			await service.summary(company.id, undefined, id),
		])
			expect(summary).toMatchObject({
				availableBalanceCents: 0,
				canRequest: false,
				documents: [{ unitId: units[1]!.id }],
				processingCount: 1,
				processingGrossCents: 500,
			});
	});

	test("units sharing a document share its balance, counted once", async () => {
		const shared = await create.unit(company, { cnpj: units[0]!.cnpj, name: "C" });
		expect(await service.summary(company.id, [units[0]!.id, shared.id])).toMatchObject({
			availableBalanceCents: 3_000,
			documents: [{ availableBalanceCents: 3_000 }, { availableBalanceCents: 3_000 }],
		});
	});

	test("the request draws on the unit's document, whatever the Pix key of the company", async () => {
		await prisma.company.update({ data: { withdrawalPixKey: "outra" }, where: { id: company.id } });
		const requested = await service.request(company.id, userId, 1_000, units[0]!.id);
		expect(requested).toMatchObject({ feeCents: 350, netAmountCents: 650, status: "PENDING" });
		expect(await stored(requested.id)).toMatchObject({
			cnpj: units[0]!.cnpj,
			companyId: company.id,
			externalWithdrawalId: simpay.withdrawals[0]!.id,
			pixKey: units[0]!.cnpj,
			requestedById: userId,
			unitId: units[0]!.id,
		});
		expect(simpay.withdrawals[0]).toMatchObject({
			document: { includeUnattributed: false, value: units[0]!.cnpj },
			requestId: requested.id,
		});
	});

	test("needs a complete unit of the company", async () => {
		const incomplete = await prisma.unit.findFirstOrThrow({ where: { cnpj: null, companyId: company.id } });
		const foreign = await create.unit(other);
		for (const unitId of [null, incomplete.id, foreign.id])
			await expect(service.request(company.id, userId, 1_000, unitId)).rejects.toMatchObject(
				failing("WITHDRAWAL_INVALID_CNPJ"),
			);
		expect(await prisma.withdrawal.count({ where: { companyId: company.id } })).toBe(0);
	});
});

describe("wallet of the company", () => {
	test("is the only target, takes the history without a document and ignores a chosen unit", async () => {
		await prisma.company.update({ data: { cnpjSource: "COMPANY" }, where: { id: company.id } });
		const unit = await create.unit(company);
		expect(await service.summary(company.id, undefined, unit.id)).toMatchObject({
			availableBalanceCents: 100_000,
			documents: [{ availableBalanceCents: 100_000, cnpj: company.cnpj, label: "Empresa", unitId: null }],
		});
		const requested = await service.request(company.id, userId, 1_000, unit.id);
		expect(requested).toMatchObject({ cnpj: company.cnpj, unitId: null });
		expect(simpay.withdrawals[0]!.document).toEqual({ includeUnattributed: true, value: company.cnpj! });
		expect(await service.list(company.id, 1, 10, undefined, unit.id)).toMatchObject({
			items: [{ id: requested.id }],
		});
		// A caller restricted to units has no share of a wallet that cannot be split.
		expect(await service.summary(company.id, [unit.id])).toMatchObject({
			availableBalanceCents: 0,
			canRequest: false,
			documents: [],
		});
	});

	test("the only unit does not take the history without a document, which is the company's", async () => {
		const unit = await create.unit(company);
		await service.request(company.id, userId, 1_000, unit.id);
		expect(simpay.withdrawals[0]!.document).toEqual({ includeUnattributed: false, value: unit.cnpj! });
	});

	test("without units, a company configured per unit still withdraws by its own document", async () => {
		expect(await service.summary(company.id)).toMatchObject({ documents: [{ cnpj: company.cnpj }] });
		expect(await service.request(company.id, userId, 1_000)).toMatchObject({ cnpj: company.cnpj });
		const bare = await create.company({ cnpj: null });
		expect(await service.summary(bare.id)).toMatchObject({ canRequest: false, documents: [] });
		await expect(service.request(bare.id, userId, 1_000)).rejects.toMatchObject(
			failing("WITHDRAWAL_INVALID_CNPJ"),
		);
	});

	test("without any document the wallet is shown as not configured and nothing can be asked", async () => {
		const bare = await create.company({
			cnpj: null,
			cnpjSource: "COMPANY",
			withdrawalMinimumCents: 500,
			withdrawalPixKey: "chave",
		});
		expect(await service.summary(bare.id)).toMatchObject({
			blockReason: "MERCHANT_NOT_CONFIGURED",
			configured: false,
			minimumCents: 500,
			pixKey: "chave",
		});
		expect(await service.summary("inexistente")).toMatchObject({
			configured: false,
			minimumCents: null,
			pixKey: null,
		});
		for (const attempt of [
			() => service.quote(bare.id, 1_000),
			() => service.request(bare.id, userId, 1_000),
			() => service.list(bare.id, 1, 10),
			() => service.quote("inexistente", 1_000),
		])
			await expect(attempt()).rejects.toMatchObject(failing("WITHDRAWAL_MERCHANT_NOT_CONFIGURED"));
	});
});

describe("amounts", () => {
	test("the company minimum is accepted exactly; zero, negative and fractional values never are", async () => {
		await prisma.company.update({ data: { withdrawalMinimumCents: 1_000 }, where: { id: company.id } });
		expect(await service.quote(company.id, 1_000)).toMatchObject({ feeCents: 350, netAmountCents: 650 });
		for (const attempt of [
			() => service.quote(company.id, 999),
			() => service.request(company.id, userId, 999),
		])
			await expect(attempt()).rejects.toMatchObject(failing("WITHDRAWAL_AMOUNT_BELOW_MINIMUM"));
		for (const cents of [0, -1, 1_000.5])
			await expect(service.request(company.id, userId, cents)).rejects.toMatchObject(
				failing("WITHDRAWAL_INVALID_AMOUNT"),
			);
		expect(await prisma.withdrawal.count({ where: { companyId: company.id } })).toBe(0);
	});
});

describe("provider failures", () => {
	test("reach the user with the provider's message, when there is one", async () => {
		for (const [failure, description] of [
			[new PaymentProviderError("Simpay", "Fora do ar", 503), "Fora do ar"],
			["sem detalhes", undefined],
		] as const) {
			simpay.failure = failure;
			for (const attempt of [
				() => service.summary(company.id),
				() => service.quote(company.id, 1_000),
				() => service.request(company.id, userId, 1_000),
			])
				await expect(attempt()).rejects.toMatchObject({
					description,
					message: "WITHDRAWAL_PROVIDER_ERROR",
				});
		}
	});

	test("a request with an unknown outcome is kept and settled by the next look at the history", async () => {
		const accept = simpay.requestWithdrawal;
		simpay.requestWithdrawal = async (...args) => {
			await accept(...args);
			throw new Error("timeout");
		};
		await expect(service.request(company.id, userId, 1_000)).rejects.toMatchObject(
			failing("WITHDRAWAL_PROVIDER_ERROR"),
		);
		const local = await prisma.withdrawal.findFirstOrThrow({ where: { companyId: company.id } });
		expect(local).toMatchObject({ rejectionReason: "timeout", status: "submitting" });
		expect(await service.list(company.id, 1, 10)).toMatchObject({
			items: [{ externalWithdrawalId: simpay.withdrawals[0]!.id, rejectionReason: null, status: "PENDING" }],
		});
	});
});

describe("history", () => {
	test("is paged from the newest, with the rejection reason, and stays readable offline", async () => {
		const first = await service.request(company.id, userId, 1_000);
		const second = await service.request(company.id, userId, 2_000);
		simpay.settle(first.externalWithdrawalId, "REJECTED", { rejectionReason: "Chave inválida" });
		expect(await service.list(company.id, 1, 1)).toMatchObject({
			items: [{ id: second.id }],
			meta: { page: 1, pageSize: 1, totalItems: 2, totalPages: 2 },
		});
		expect(await service.list(company.id, 2, 1)).toMatchObject({
			items: [{ id: first.id, rejectionReason: "Chave inválida", status: "REJECTED" }],
		});
		simpay.failure = new Error("offline");
		expect(await service.list(company.id, 1, 10)).toMatchObject({
			items: [{ id: second.id }, { id: first.id, status: "REJECTED" }],
		});
	});

	test("is empty, with one page, for a company without withdrawals", async () => {
		await service.request(company.id, userId, 1_000);
		expect(await service.list(other.id, 1, 10)).toEqual({
			items: [],
			meta: { page: 1, pageSize: 10, totalItems: 0, totalPages: 1 },
		});
	});

	test("ignores provider rows that belong to nobody here or to another company", async () => {
		const mine = await service.request(company.id, userId, 1_000);
		const [row] = simpay.withdrawals;
		simpay.withdrawals.push(
			{ ...row!, id: "unknown", requestId: "desconhecido", status: "COMPLETED" },
			{ ...row!, id: "manual", requestId: null, status: "COMPLETED" },
			{ ...row!, companyId: other.id, id: "stolen", status: "COMPLETED" },
		);
		await service.list(other.id, 1, 10);
		expect(await stored(mine.id)).toMatchObject({ externalWithdrawalId: row!.id, status: "PENDING" });
		expect((await service.list(company.id, 1, 10)).meta.totalItems).toBe(1);
	});

	test("a unit filter still finds the receipts of rows outside the provider's page", async () => {
		const [unit, busy] = [await create.unit(company), await create.unit(company)];
		const paid = await service.request(company.id, userId, 1_000, unit.id);
		const gone = await service.request(company.id, userId, 1_000, unit.id);
		await service.request(company.id, userId, 1_000, busy.id);
		await service.request(company.id, userId, 1_000, busy.id);
		simpay.settle(paid.externalWithdrawalId, "COMPLETED", { receiptAvailable: true });
		await prisma.withdrawal.updateMany({
			data: { status: "COMPLETED" },
			where: { id: { in: [paid.id, gone.id] } },
		});
		simpay.withdrawals.splice(1, 1);
		const { items } = await service.list(company.id, 1, 2, undefined, unit.id);
		expect(items.map(({ id, receiptAvailable }) => [id, receiptAvailable])).toEqual([
			[gone.id, false],
			[paid.id, true],
		]);
	});
});

describe("one withdrawal", () => {
	test("is refreshed from the provider, or shown as last known when it does not answer", async () => {
		const { externalWithdrawalId, id } = await service.request(company.id, userId, 1_000);
		simpay.settle(externalWithdrawalId, "COMPLETED", { receiptAvailable: true });
		expect(await service.get(company.id, id)).toMatchObject({ receiptAvailable: true, status: "COMPLETED" });
		expect(await stored(id)).toMatchObject({ status: "COMPLETED" });
		simpay.failure = new Error("offline");
		expect(await service.get(company.id, id)).toMatchObject({ receiptAvailable: false, status: "COMPLETED" });
	});

	test("one the provider never confirmed, or with an unknown status, is shown as being sent", async () => {
		simpay.failure = new Error("offline");
		await service.request(company.id, userId, 1_000).catch(() => {});
		const { id } = await prisma.withdrawal.findFirstOrThrow({ where: { companyId: company.id } });
		expect(await service.get(company.id, id)).toMatchObject({
			externalWithdrawalId: null,
			status: "submitting",
		});
		await expect(service.receipt(company.id, id)).rejects.toMatchObject(
			failing("WITHDRAWAL_RECEIPT_NOT_FOUND"),
		);
		await prisma.withdrawal.update({ data: { status: "NOVO" }, where: { id } });
		expect(await service.get(company.id, id)).toMatchObject({ status: "submitting" });
	});

	test("the receipt is downloaded, or its absence told apart from a failure", async () => {
		const { externalWithdrawalId, id } = await service.request(company.id, userId, 1_000);
		await expect(service.receipt(company.id, id)).rejects.toMatchObject(
			failing("WITHDRAWAL_RECEIPT_NOT_FOUND"),
		);
		simpay.receipts.set(externalWithdrawalId!, new Uint8Array([1, 2]));
		expect(await service.receipt(company.id, id)).toEqual({
			content: new Uint8Array([1, 2]),
			contentType: "application/pdf",
		});
		for (const [failure, description] of [
			[new Error("offline"), "offline"],
			["?", undefined],
		] as const) {
			simpay.failure = failure;
			await expect(service.receipt(company.id, id)).rejects.toMatchObject({
				description,
				message: "WITHDRAWAL_PROVIDER_ERROR",
			});
		}
	});

	test("does not exist for another company nor for someone of another unit", async () => {
		const [unit, second] = [await create.unit(company), await create.unit(company)];
		const { externalWithdrawalId, id } = await service.request(company.id, userId, 1_000, unit.id);
		simpay.receipts.set(externalWithdrawalId!, new Uint8Array([1]));
		expect(await service.get(company.id, id, [unit.id])).toMatchObject({ id });
		expect(await service.receipt(company.id, id, [unit.id])).toMatchObject({
			contentType: "application/pdf",
		});
		for (const args of [
			[other.id, id],
			[company.id, id, [second.id]],
		] as [string, string, string[]?][]) {
			await expect(service.get(...args)).rejects.toMatchObject(failing("WITHDRAWAL_NOT_FOUND"));
			await expect(service.receipt(...args)).rejects.toMatchObject(failing("WITHDRAWAL_NOT_FOUND"));
		}
	});
});

describe("provider events", () => {
	const event = (
		withdrawal: { externalWithdrawalId: string | null; id: string },
		data: Partial<Parameters<WithdrawalService["webhook"]>[0]> = {},
	) =>
		service.webhook({
			eventId: crypto.randomUUID(),
			externalMerchantId: company.id,
			rejectionReason: null,
			requestId: withdrawal.id,
			status: "COMPLETED",
			updatedAt: "2099-01-01T00:00:00Z",
			withdrawalId: withdrawal.externalWithdrawalId!,
			...data,
		});
	const events = (withdrawalId: string) =>
		prisma.withdrawalStatusEvent.findMany({ orderBy: { createdAt: "asc" }, where: { withdrawalId } });

	test("a repeated one changes the status and is recorded only once", async () => {
		const requested = await service.request(company.id, userId, 1_000);
		const eventId = crypto.randomUUID();
		await event(requested, { eventId });
		await event(requested, { eventId });
		expect(await stored(requested.id)).toMatchObject({ status: "COMPLETED" });
		expect(await events(requested.id)).toMatchObject([{ fromStatus: "PENDING", toStatus: "COMPLETED" }]);
	});

	test("one that arrives late does not undo a newer or a final status", async () => {
		const requested = await service.request(company.id, userId, 1_000);
		await event(requested, { status: "APPROVED", updatedAt: "2099-01-02T00:00:00Z" });
		await event(requested, { status: "PENDING", updatedAt: "2099-01-01T00:00:00Z" });
		expect(await stored(requested.id)).toMatchObject({ status: "APPROVED" });
		await event(requested, {
			rejectionReason: "Conta encerrada",
			status: "REJECTED",
			updatedAt: "2099-01-02T00:00:00Z",
		});
		await event(requested, { status: "COMPLETED", updatedAt: "2099-01-03T00:00:00Z" });
		expect(await stored(requested.id)).toMatchObject({
			rejectionReason: "Conta encerrada",
			status: "REJECTED",
		});
		expect((await events(requested.id)).map(({ toStatus }) => toStatus)).toEqual(["APPROVED", "REJECTED"]);
	});

	test("without our id, the withdrawal is found by the provider's", async () => {
		const requested = await service.request(company.id, userId, 1_000);
		await event(requested, { requestId: null });
		expect(await stored(requested.id)).toMatchObject({ status: "COMPLETED" });
	});

	test("one that confirms a request whose answer was lost links both", async () => {
		simpay.failure = new Error("timeout");
		await service.request(company.id, userId, 1_000).catch(() => {});
		const local = await prisma.withdrawal.findFirstOrThrow({ where: { companyId: company.id } });
		await event(local, { status: "APPROVED", withdrawalId: "provider-late" });
		expect(await stored(local.id)).toMatchObject({
			externalWithdrawalId: "provider-late",
			rejectionReason: null,
			status: "APPROVED",
		});
	});

	test("unknown statuses, dates, withdrawals and other companies change nothing", async () => {
		const requested = await service.request(company.id, userId, 1_000);
		for (const data of [
			{ status: "NOVO" },
			{ updatedAt: "ontem" },
			{ withdrawalId: "outro" },
			{ requestId: "inexistente" },
			{ externalMerchantId: other.id },
			{ externalMerchantId: other.id, requestId: null },
		])
			expect(await event(requested, data)).toEqual({ ok: true });
		expect(await stored(requested.id)).toMatchObject({ status: "PENDING" });
		expect(await events(requested.id)).toEqual([]);
	});
});

describe("retroactive attribution of payments", () => {
	test("sends only the confirmed online payments of each company, as a rehearsal unless told otherwise", async () => {
		const pay = async (owner: Company, data: Parameters<typeof create.payment>[1]) =>
			create.payment(
				await create.order({ customer: await create.customer(owner), unit: await create.unit(owner) }),
				data,
			);
		await prisma.payment.deleteMany();
		const bare = await create.company({ cnpj: null, cnpjSource: "COMPANY" });
		await pay(company, { simpayPaymentId: "a1", status: "confirmed" });
		await pay(company, { simpayPaymentId: "a2", status: "confirmed" });
		await pay(company, { simpayPaymentId: "a3", status: "pending" });
		await pay(company, { status: "confirmed" });
		await pay(other, { simpayPaymentId: "b1", status: "confirmed" });
		await pay(bare, { simpayPaymentId: "c1", status: "confirmed" });
		const reconcile = new ReconcileSimpayPayments(prisma, simpay as unknown as SimpayClient);
		const results = await reconcile.execute();
		expect(results.find(({ companyId }) => companyId === company.id)).toMatchObject({
			dryRun: true,
			integrationKey: `sim-delivery_${company.slug}`,
			paymentCount: 2,
		});
		const sent = simpay.reconciled.map(row => ({ ...row, paymentIds: row.paymentIds.sort() }));
		expect(sent).toHaveLength(2);
		expect(sent).toContainEqual({ companyId: company.id, dryRun: true, paymentIds: ["a1", "a2"] });
		expect(sent).toContainEqual({ companyId: other.id, dryRun: true, paymentIds: ["b1"] });
		await reconcile.execute(false);
		expect(simpay.reconciled.slice(2).every(({ dryRun }) => !dryRun)).toBe(true);
	});
});
