import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { BuyerFeeSync } from "../../src/modules/platformFees/buyerFeeSync";
import { setFeeModeSource } from "../../src/modules/platformFees/companyFeeMode";
import { CompanyFees, PlatformFees } from "../../src/modules/platformFees/useCases";
import { PaymentProviderError } from "../../src/shared/infra/paymentProviderError";
import type { SimpayClient, SimpayCompanyFees } from "../../src/shared/infra/simpay";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

const totals = (order = [0, 0], product = [0, 0]) => ({
	order: { fixedValue: order[1]!, percentageValue: order[0]! },
	product: { fixedValue: product[1]!, percentageValue: product[0]! },
});
const lane = (ratePpm: number, method: "CREDIT_CARD" | "PIX" = "PIX") => ({
	channel: "ONLINE" as const,
	fixedCents: 0,
	installments: 1,
	method,
	ratePpm,
});

/** SimIntPay's side: it stores the totals per company and moves the revision on every buyer fee write. */
class FakeSimpay {
	readonly fees = new Map<string, SimpayCompanyFees>();
	readonly writes: string[] = [];

	register(companyId: string, data: Partial<SimpayCompanyFees> = {}) {
		this.fees.set(companyId, {
			additiveFees: { effective: totals(), revision: "0" },
			costs: [lane(9_800)],
			disabledLanes: [],
			lanes: [lane(10_000)],
			mode: "BOTH",
			version: "1",
			...data,
		});
	}
	/** What an admin does directly at SimIntPay. */
	overrideTotals(companyId: string, effective: ReturnType<typeof totals>) {
		const fees = this.fees.get(companyId)!;
		const revision = String(Number(fees.additiveFees!.revision) + 1);
		this.fees.set(companyId, { ...fees, additiveFees: { effective, revision } });
	}
	totalsOf = (companyId: string) => this.fees.get(companyId)!.additiveFees!.effective;
	companyFees = async (companyId: string) => {
		const fees = this.fees.get(companyId);
		if (!fees) throw new PaymentProviderError("Simpay", "unknown", 404);
		return fees;
	};
	saveCompanyFees: SimpayClient["saveCompanyFees"] = async (companyId, input) => {
		const fees = await this.companyFees(companyId);
		if (input.additiveFees && input.additiveRevision !== fees.additiveFees!.revision)
			throw new PaymentProviderError("Simpay", "revision conflict", 409);
		if (input.additiveFees) this.overrideTotals(companyId, input.additiveFees);
		const saved = {
			...this.fees.get(companyId)!,
			disabledLanes: input.disabledLanes ?? fees.disabledLanes,
			lanes: input.lanes.length ? input.lanes : fees.lanes,
			mode: input.mode ?? fees.mode,
			version: String(Number(fees.version) + 1),
		};
		this.fees.set(companyId, saved);
		this.writes.push(companyId);
		return saved;
	};
}

const simpay = new FakeSimpay();
const platformFees = new PlatformFees(prisma, new BuyerFeeSync(prisma, simpay));
const companyFees = new CompanyFees(prisma, simpay, {
	feeDefaults: async () => ({ costs: [lane(5_000)], lanes: [lane(6_000)] }),
});

/** Connected to SimIntPay, with Delivery owning the buyer fees. */
async function connected(data: Partial<SimpayCompanyFees> = {}) {
	const company = await create.company();
	await prisma.companySimpayIntegration.create({
		data: { companyId: company.id, registrationId: company.id, status: "READY" },
	});
	simpay.register(company.id, data);
	return company;
}
let sequence = 0;
const fee = (data: Partial<Parameters<PlatformFees["create"]>[0]> = {}) =>
	platformFees.create({
		applicationScope: "order",
		displayMode: "checkout_only",
		name: `Taxa ${++sequence}`,
		percentageValue: 200,
		...data,
	});
const stored = (id: string) => prisma.platformFee.findUniqueOrThrow({ where: { id } });

let company: Awaited<ReturnType<typeof connected>>;
let other: Awaited<ReturnType<typeof connected>>;
beforeAll(() => setFeeModeSource(simpay));
afterAll(() => setFeeModeSource(null));
beforeEach(async () => {
	await prisma.platformFee.deleteMany();
	[company, other] = await Promise.all([connected(), connected()]);
});

describe("global fees", () => {
	test("a new fee is active, reaches every company and shows its normalized name", async () => {
		const created = await fee({ fixedValue: 100, name: "  Taxa   de Serviço " });
		expect(created).toMatchObject({ fixedValue: 100, name: "Taxa de Serviço", percentageValue: 200 });
		expect(await stored(created.id)).toMatchObject({ active: true, nameKey: "taxa de serviço" });
		expect(simpay.totalsOf(company.id)).toEqual(totals([200, 100]));
		expect(simpay.totalsOf(other.id)).toEqual(totals([200, 100]));
	});

	test("an inactive fee is not charged", async () => {
		await fee({ active: false });
		expect(simpay.totalsOf(company.id)).toEqual(totals());
	});

	test("either component is enough, but not none", async () => {
		expect(await fee({ fixedValue: 1, percentageValue: undefined })).toMatchObject({ percentageValue: 0 });
		expect(await fee({ percentageValue: 1 })).toMatchObject({ fixedValue: 0 });
		await expect(fee({ percentageValue: 0 })).rejects.toMatchObject({ message: "INVALID_PLATFORM_FEE" });
		expect(await prisma.platformFee.count()).toBe(2);
	});

	test("only a product fee may appear outside the checkout", async () => {
		await expect(fee({ displayMode: "embedded" })).rejects.toMatchObject({
			message: "INVALID_PLATFORM_FEE",
		});
		await fee({ applicationScope: "product", displayMode: "embedded", percentageValue: 300 });
		expect(simpay.totalsOf(company.id)).toEqual(totals([0, 0], [300, 0]));
	});

	test("a change is validated with the stored values and reaches the companies", async () => {
		const { id } = await fee();
		await expect(platformFees.update(id, { percentageValue: 0 })).rejects.toMatchObject({
			message: "INVALID_PLATFORM_FEE",
		});
		await expect(platformFees.update(id, { displayMode: "embedded" })).rejects.toMatchObject({
			message: "INVALID_PLATFORM_FEE",
		});
		expect(await stored(id)).toMatchObject({ displayMode: "checkout_only", percentageValue: 200 });

		await platformFees.update(id, { percentageValue: 350 });
		expect((await stored(id)).name).toBe(`Taxa ${sequence}`);
		expect(simpay.totalsOf(company.id)).toEqual(totals([350, 0]));
		await platformFees.update(id, { name: " Outra  taxa " });
		expect(await stored(id)).toMatchObject({ name: "Outra taxa", nameKey: "outra taxa" });
	});

	test("a removed fee stops being charged and listed, but its row stays for old orders", async () => {
		const [removed, kept] = [await fee(), await fee({ percentageValue: 100 })];
		await platformFees.remove(removed.id);
		expect(await stored(removed.id)).toMatchObject({ active: false, deletedAt: expect.any(Date) });
		expect((await platformFees.list()).map(({ id }) => id)).toEqual([kept.id]);
		expect(simpay.totalsOf(company.id)).toEqual(totals([100, 0]));
		for (const attempt of [
			() => platformFees.remove(removed.id),
			() => platformFees.update(removed.id, { percentageValue: 1 }),
			() => platformFees.listCompanies(removed.id),
			() => platformFees.upsertCompany(removed.id, company.id, { active: true }),
		])
			await expect(attempt()).rejects.toMatchObject({ message: "PLATFORM_FEE_NOT_FOUND" });
	});
});

test("the name of a removed fee can be used again", async () => {
	const removed = await fee({ name: "Conveniência" });
	await platformFees.remove(removed.id);
	const again = await fee({ name: "conveniência" });
	expect((await platformFees.list()).map(({ id }) => id)).toEqual([again.id]);
	expect(await stored(removed.id)).toMatchObject({ name: "Conveniência" });
});

describe("company exceptions", () => {
	test("replace each component separately, only for that company", async () => {
		const { id } = await fee({ fixedValue: 100 });
		await platformFees.upsertCompany(id, company.id, { active: true, percentageOverride: 500 });
		const rows = await platformFees.listCompanies(id);
		expect(rows.find(row => row.companyId === company.id)).toEqual({
			active: true,
			companyId: company.id,
			companyName: company.name,
			effectiveFixed: 100,
			effectivePercentage: 500,
			fixedOverride: null,
			inherited: false,
			percentageOverride: 500,
		});
		expect(rows.find(row => row.companyId === other.id)).toMatchObject({
			effectivePercentage: 200,
			inherited: true,
			percentageOverride: null,
		});
		expect(simpay.totalsOf(company.id)).toEqual(totals([500, 100]));
		expect(simpay.totalsOf(other.id)).toEqual(totals([200, 100]));
		expect((await platformFees.list())[0]).toMatchObject({ id, percentageValue: 200 });
	});

	test("can switch the fee off, change it later and go back to the global values", async () => {
		const { id } = await fee({ fixedValue: 100 });
		await platformFees.upsertCompany(id, company.id, { active: false });
		expect(simpay.totalsOf(company.id)).toEqual(totals());
		expect((await platformFees.listCompanies(id)).find(row => row.companyId === company.id)).toMatchObject({
			active: false,
		});
		await platformFees.upsertCompany(id, company.id, { active: true, fixedOverride: 0 });
		expect(simpay.totalsOf(company.id)).toEqual(totals([200, 0]));
		await platformFees.upsertCompany(id, other.id, { active: false });
		await platformFees.resetCompany(id, company.id);
		expect(simpay.totalsOf(company.id)).toEqual(totals([200, 100]));
		expect(await prisma.companyFeeOverride.findMany({ where: { feeId: id } })).toMatchObject([
			{ active: false, companyId: other.id },
		]);
	});

	test("cannot zero both components", async () => {
		const { id } = await fee();
		await expect(
			platformFees.upsertCompany(id, company.id, { active: true, percentageOverride: 0 }),
		).rejects.toMatchObject({ message: "INVALID_PLATFORM_FEE" });
		expect(await prisma.companyFeeOverride.count({ where: { feeId: id } })).toBe(0);
	});

	test("need a company that exists", async () => {
		const { id } = await fee();
		await expect(platformFees.upsertCompany(id, "none", { active: false })).rejects.toMatchObject({
			message: "COMPANY_NOT_FOUND_FOR_FEES",
		});
	});
});

describe("fees of a company", () => {
	test("the defaults come from SimIntPay", async () => {
		expect(await companyFees.defaults()).toEqual({ costs: [lane(5_000)], lanes: [lane(6_000)] });
	});

	test("shows the named buyer fees except when the company only pays SimIntPay's", async () => {
		await fee({ name: "Serviço" });
		expect(await companyFees.get(company.id)).toMatchObject({
			buyerFeeOverride: null,
			buyerFees: [{ name: "Serviço", percentageValue: 200 }],
			effectiveTotals: totals([200, 0]),
			underCovered: false,
		});
		await companyFees.update(company.id, { mode: "SIMINTPAY_ONLY" });
		expect(await companyFees.get(company.id)).toMatchObject({ buyerFees: [], mode: "SIMINTPAY_ONLY" });
		expect(await companyFees.get(other.id)).toMatchObject({ mode: "BOTH" });
	});

	test("flags only companies whose fees do not cover the cost, skipping the unreachable ones", async () => {
		const uncovered = await connected({ lanes: [lane(9_799)] });
		const exact = await connected({ lanes: [lane(9_800)] });
		const unknownTotals = await connected({ additiveFees: undefined, lanes: [] });
		const unregistered = await create.company();
		const ids = await companyFees.underCoveredCompanyIds();
		expect(ids).toContain(uncovered.id);
		for (const { id } of [exact, unknownTotals, unregistered]) expect(ids).not.toContain(id);
	});

	test("disabling a lane takes it out of the coverage and keeps the seller fees", async () => {
		const card = lane(40_000, "CREDIT_CARD");
		const edited = await connected({ costs: [lane(9_800), card], lanes: [lane(10_000)] });
		expect(await companyFees.get(edited.id)).toMatchObject({ underCovered: true });
		expect(await companyFees.update(edited.id, { disabledLanes: ["CREDIT_CARD/1"] })).toMatchObject({
			disabledLanes: ["CREDIT_CARD/1"],
			underCovered: false,
		});
		expect(simpay.fees.get(edited.id)!.lanes).toEqual([lane(10_000)]);

		const seller = { lanes: [lane(9_000)], version: simpay.fees.get(edited.id)!.version };
		await expect(companyFees.update(edited.id, { seller })).rejects.toMatchObject({
			message: "FEES_BELOW_ACQUIRER_COST",
		});
		expect(simpay.fees.get(edited.id)!.lanes).toEqual([lane(10_000)]);
		expect(await companyFees.get(edited.id)).toMatchObject({ underCovered: false });
	});

	test("nothing is written when nothing changes", async () => {
		const before = simpay.writes.length;
		await companyFees.update(company.id, { mode: "BOTH" });
		expect(simpay.writes.length).toBe(before);
	});

	test("totals changed at SimIntPay rule until released, then Delivery's catalog is charged again", async () => {
		const { id } = await fee();
		simpay.overrideTotals(company.id, totals([900, 0]));
		expect(await companyFees.get(company.id)).toMatchObject({
			buyerFeeOverride: totals([900, 0]),
			buyerFees: [],
		});
		// The associations stop applying to this company only.
		expect(await prisma.companyFeeOverride.findMany({ where: { feeId: id } })).toMatchObject([
			{ active: false, companyId: company.id },
		]);
		await platformFees.upsertCompany(id, company.id, { active: true });
		await companyFees.update(company.id, { mode: "ADDITIVE_ONLY" });
		expect(simpay.fees.get(company.id)).toMatchObject({
			additiveFees: { effective: totals([900, 0]) },
			mode: "ADDITIVE_ONLY",
		});

		const released = await companyFees.update(company.id, { releaseBuyerFeeOverride: true });
		expect(released.buyerFeeOverride).toBeNull();
		await platformFees.upsertCompany(id, company.id, { active: true });
		expect(simpay.totalsOf(company.id)).toEqual(totals([200, 0]));
		expect(simpay.totalsOf(other.id)).toEqual(totals([200, 0]));
	});

	test("without SimIntPay's buyer totals the page fails instead of showing zero", async () => {
		const legacy = await connected({ additiveFees: undefined });
		await expect(companyFees.get(legacy.id)).rejects.toThrow("refusing to infer zero rates");
	});
});

test("a company SimIntPay cannot reach does not stop the others from being updated", async () => {
	const log = spyOn(console, "error").mockImplementation(() => {});
	const broken = await connected();
	simpay.fees.get(broken.id)!.additiveFees = undefined;
	const save = simpay.companyFees;
	simpay.companyFees = async id => {
		if (id === broken.id) throw new PaymentProviderError("Simpay", "down", 503);
		return save(id);
	};
	try {
		await fee();
		expect(simpay.totalsOf(company.id)).toEqual(totals([200, 0]));
		expect(log).toHaveBeenCalledTimes(1);
	} finally {
		simpay.companyFees = save;
		log.mockRestore();
	}
});
