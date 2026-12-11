import { describe, expect, it, mock } from "bun:test";
import type { SimpayClient } from "@/shared/infra/simpay";
import type { PrismaInstance } from "@/shared/infra/sql";
import { WithdrawalService } from "./service";

function setup(minimum: number | null = null) {
	const company = {
		cnpj: "11222333000181",
		id: "company-1",
		slug: "zero-grau",
		withdrawalMinimumCents: minimum,
		withdrawalCnpjSource: "UNIT",
		withdrawalPixKey: null as string | null,
	};
	const withdrawals: Array<Record<string, unknown>> = [];
	const statusEvents: Array<Record<string, unknown>> = [];
	const prismaData = {
		company: {
			findUnique: mock(async () => company),
			update: mock(async ({ data }: { data: { withdrawalPixKey?: string } }) => {
				company.withdrawalPixKey = data.withdrawalPixKey ?? company.withdrawalPixKey;
				return company;
			}),
		},
		unit: {
			findFirst: mock(async ({ where }: { where: { id?: string } }) => (!where.id ? { id: "unit-1" } : where.id === "unit-1" ? { cnpj: "99888777000166", id: "unit-1" } : where.id === "unit-2" ? { cnpj: null, id: "unit-2" } : null)),
			findMany: mock(async () => [{ cnpj: "99888777000166", id: "unit-1", name: "Centro" }, { cnpj: null, id: "unit-2", name: "Norte" }]),
		},
		withdrawal: {
			aggregate: mock(async () => ({ _count: 0, _sum: { grossAmountCents: null } })),
			create: mock(async ({ data }: { data: Record<string, unknown> }) => {
				const item = {
					...data,
					createdAt: new Date("2026-09-16T12:00:00Z"),
					externalWithdrawalId: null,
					feeCents: 0,
					id: "withdrawal-1",
					netAmountCents: 0,
					providerUpdatedAt: null,
					rejectionReason: null,
					status: "submitting",
					updatedAt: new Date("2026-09-16T12:00:00Z"),
				};
				withdrawals.push(item);
				return item;
			}),
			findFirst: mock(async ({ where }: { where: { companyId: string; externalWithdrawalId?: string; id?: string } }) =>
				withdrawals.find(item => item.companyId === where.companyId && (where.id ? item.id === where.id : item.externalWithdrawalId === where.externalWithdrawalId)) ?? null),
			update: mock(async ({ data, where }: { data: Record<string, unknown>; where: { id: string } }) => {
				const item = withdrawals.find(candidate => candidate.id === where.id)!;
				Object.assign(item, data, { updatedAt: new Date("2026-09-16T12:01:00Z") });
				return item;
			}),
		},
		withdrawalStatusEvent: {
			upsert: mock(async ({ create }: { create: Record<string, unknown> }) => {
				const existing = statusEvents.find(event => event.providerEventId === create.providerEventId);
				if (existing) return existing;
				statusEvents.push(create);
				return create;
			}),
		},
	} as Record<string, unknown>;
	prismaData.$transaction = async (callback: (tx: unknown) => unknown) => callback(prismaData);
	const prisma = prismaData as unknown as PrismaInstance;
	const simpay = {
		quoteWithdrawal: mock(async (_merchant: unknown, grossAmountCents: number) => ({
			feeCents: 100,
			grossAmountCents,
			netAmountCents: grossAmountCents - 100,
		})),
		requestWithdrawal: mock(async (_merchant: unknown, input: { grossAmountCents: number; pixKey: string; requestId: string }) => ({
			createdAt: "2026-09-16T12:00:00Z",
			feeCents: 100,
			grossAmountCents: input.grossAmountCents,
			id: "provider-1",
			netAmountCents: input.grossAmountCents - 100,
			pixKey: input.pixKey,
			rejectionReason: null,
			requestId: input.requestId,
			status: "PENDING",
			updatedAt: "2026-09-16T12:00:00Z",
		})),
	} as unknown as SimpayClient;
	return { company, service: new WithdrawalService(prisma, simpay), simpay, statusEvents, withdrawals };
}

describe("WithdrawalService", () => {
	it("allows any positive gross amount when company minimum is unset", async () => {
		const { service, simpay } = setup(null);

		await expect(service.quote("company-1", 1_000)).resolves.toEqual({
			feeCents: 100,
			grossAmountCents: 1_000,
			netAmountCents: 900,
		});
		expect(simpay.quoteWithdrawal).toHaveBeenCalledWith({ externalMerchantId: "company-1", integrationKey: "sim-delivery_zero-grau" }, 1_000);
	});

	it("enforces configured company minimum before calling SIM INT PAY", async () => {
		const { service, simpay } = setup(5_000);

		await expect(service.quote("company-1", 4_999)).rejects.toThrow("WITHDRAWAL_AMOUNT_BELOW_MINIMUM");
		expect(simpay.quoteWithdrawal).not.toHaveBeenCalled();
	});

	it("uses local idempotency id and the company CNPJ as Pix key and document", async () => {
		const { company, service, simpay } = setup();
		company.withdrawalCnpjSource = "COMPANY";

		const result = await service.request("company-1", "user-1", 10_000);

		expect(simpay.requestWithdrawal).toHaveBeenCalledWith({ externalMerchantId: "company-1", integrationKey: "sim-delivery_zero-grau" }, {
			document: { includeUnattributed: true, value: "11222333000181" },
			grossAmountCents: 10_000,
			pixKey: "11222333000181",
			requestId: "withdrawal-1",
		});
		expect(result).toMatchObject({ externalWithdrawalId: "provider-1", status: "PENDING" });
	});

	it("withdraws a unit's own CNPJ as Pix key against that document only", async () => {
		const { service, simpay, withdrawals } = setup();

		await service.request("company-1", "user-1", 10_000, "unit-1");

		expect(simpay.requestWithdrawal).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			document: { includeUnattributed: false, value: "99888777000166" },
			pixKey: "99888777000166",
		}));
		expect(withdrawals[0]).toMatchObject({ cnpj: "99888777000166", unitId: "unit-1" });
	});

	it("withdraws a unit without own CNPJ against the company document, excluding undocumented history while several documents exist", async () => {
		const { service, simpay } = setup();

		await service.request("company-1", "user-1", 10_000, "unit-2");

		expect(simpay.requestWithdrawal).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			document: { includeUnattributed: false, value: "11222333000181" },
		}));
	});

	it("requires a unit while withdrawals are per unit, and rejects foreign units", async () => {
		const { service, simpay } = setup();

		await expect(service.request("company-1", "user-1", 10_000)).rejects.toThrow("WITHDRAWAL_INVALID_CNPJ");
		await expect(service.request("company-1", "user-1", 10_000, "unit-x")).rejects.toThrow("WITHDRAWAL_INVALID_CNPJ");
		expect(simpay.requestWithdrawal).not.toHaveBeenCalled();
	});

	it("lists every unit as a target with the balance of its own document", async () => {
		const { service, simpay } = setup();
		(simpay as unknown as Record<string, unknown>).getWithdrawalSummary = mock(async (_merchant: unknown, document?: { value: string }) => ({
			availableBalanceCents: document?.value === "99888777000166" ? 5_000 : 700,
			blockReason: null,
			canRequest: true,
			feePolicy: { fixedCents: 350, percentBasisPoints: 0 },
			processingCount: 0,
			processingGrossCents: 0,
		}));

		const summary = await service.summary("company-1");

		expect(summary.documents.map(({ availableBalanceCents, label, unitId }) => ({ availableBalanceCents, label, unitId }))).toEqual([
			{ availableBalanceCents: 5_000, label: "Centro", unitId: "unit-1" },
			{ availableBalanceCents: 700, label: "Norte", unitId: "unit-2" },
		]);
	});

	it("accepts a repeated provider event without duplicating audit events", async () => {
		const { service, statusEvents, withdrawals } = setup();
		await service.request("company-1", "user-1", 10_000, "unit-1");
		const event = {
			eventId: "provider-1:COMPLETED",
			externalMerchantId: "company-1",
			rejectionReason: null,
			requestId: "withdrawal-1",
			status: "COMPLETED",
			updatedAt: "2026-09-16T12:02:00Z",
			withdrawalId: "provider-1",
		};

		await service.webhook(event);
		await service.webhook(event);

		expect(statusEvents).toHaveLength(1);
		expect(withdrawals[0]?.status).toBe("COMPLETED");
	});
});
