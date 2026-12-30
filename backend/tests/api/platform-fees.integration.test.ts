import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Caller, CallOptions } from "../support/api";
import * as create from "../support/factories";
import { prisma } from "../support/factories";
import type { ReceivedRequest } from "../support/fakes";
import { ids, listed, type Panel, startPanel } from "../support/panel";

const totals = (order: [number, number] = [0, 0], product: [number, number] = [0, 0]) => ({
	order: { fixedValue: order[1], percentageValue: order[0] },
	product: { fixedValue: product[1], percentageValue: product[0] },
});
const lane = (ratePpm: number, method = "PIX") => ({
	channel: "ONLINE",
	fixedCents: 0,
	installments: 1,
	method,
	ratePpm,
});
const newFees = () => ({
	additiveFees: { effective: totals(), revision: "0" },
	costs: [lane(9_800)],
	disabledLanes: [] as string[],
	lanes: [lane(10_000)],
	mode: "BOTH",
	version: "1",
});
type Fees = ReturnType<typeof newFees>;

let panel: Panel;
let superAdmin: Caller;
/** SimIntPay's side: the fees of each company it knows. Every write of the buyer totals moves their revision. */
const provider = new Map<string, Fees>();
beforeAll(async () => {
	panel = await startPanel();
	superAdmin = await panel.api.as("superAdmin");
	panel.api.backend.simpay.reply = answer;
}, 90_000);
beforeEach(async () => {
	await prisma.platformFee.deleteMany();
	for (const { id } of [panel.company, panel.foreign]) await connect(id);
});
afterAll(() => panel?.stop());

/** Registers the company at SimIntPay, with the buyer fees still under Delivery's control. */
async function connect(companyId: string, data: Partial<Fees> = {}) {
	const row = {
		buyerFeeOverridden: false,
		buyerFeeRevision: null,
		registrationId: companyId,
		status: "READY",
	};
	await prisma.companySimpayIntegration.upsert({
		create: { companyId, ...row },
		update: row,
		where: { companyId },
	});
	provider.set(companyId, { ...newFees(), ...data });
}
/** What someone changes directly at SimIntPay. */
function override(companyId: string, effective: Fees["additiveFees"]["effective"]) {
	const fees = provider.get(companyId)!;
	fees.additiveFees = { effective, revision: String(Number(fees.additiveFees.revision) + 1) };
}
function answer({ body, method, path }: ReceivedRequest) {
	if (path === "/platform-registrations/fees/defaults") return { costs: [lane(5_000)], lanes: [lane(6_000)] };
	const companyId = /^\/platform-registrations\/([^/]+)\/fees$/.exec(path)?.[1];
	const fees = companyId && provider.get(companyId);
	if (!fees) return Response.json({ message: "empresa desconhecida" }, { status: 404 });
	if (method === "PUT") {
		const { additiveFees, additiveRevision, disabledLanes, lanes, mode } = body as Partial<Fees> & {
			additiveFees?: Fees["additiveFees"]["effective"];
			additiveRevision?: string;
		};
		if (additiveFees && additiveRevision !== fees.additiveFees.revision)
			return Response.json({ message: "as taxas mudaram" }, { status: 409 });
		if (additiveFees) override(companyId, additiveFees);
		Object.assign(fees, {
			disabledLanes: disabledLanes ?? fees.disabledLanes,
			lanes: lanes?.length ? lanes : fees.lanes,
			mode: mode ?? fees.mode,
			version: String(Number(fees.version) + 1),
		});
	}
	return fees;
}

let sequence = 0;
const fee = (data: Partial<Parameters<typeof prisma.platformFee.create>[0]["data"]> = {}) => {
	const name = `Taxa ${++sequence}`;
	return prisma.platformFee.create({
		data: {
			applicationScope: "order",
			displayMode: "checkout_only",
			name,
			nameKey: name.toLowerCase(),
			percentageValue: 200,
			...data,
		},
	});
};
const stored = (id: string) => prisma.platformFee.findUnique({ where: { id } });
const exceptions = (feeId: string) => prisma.companyFeeOverride.findMany({ where: { feeId } });
const charged = ({ id }: { id: string }) => provider.get(id)!.additiveFees.effective;
const missing = { body: { error: "PLATFORM_FEE_NOT_FOUND" }, status: 404 };
const invalid = { body: { error: "INVALID_PLATFORM_FEE" }, status: 400 };
/** Nobody signed in, the owner, a manager and a customer ask for the same. */
const outsiders = (name: string, request: CallOptions = {}) =>
	panel.statuses(name, request, panel.owner, panel.manager, panel.customer);
const REFUSED = [401, 403, 403, 403];

describe("GET /platform-fees", () => {
	const list = "GET /platform-fees";

	test("lists the newest first, with how many companies have an exception and without the removed ones", async () => {
		const older = await fee({ createdAt: new Date("2026-01-01") });
		const newer = await fee({ active: false, createdAt: new Date("2026-02-01") });
		const removed = await fee({ deletedAt: new Date() });
		await prisma.companyFeeOverride.create({
			data: { active: false, companyId: panel.foreign.id, feeId: older.id },
		});
		const { body, status } = await superAdmin.call(list);
		expect(status).toBe(200);
		expect(listed(body, older, newer, removed)).toEqual(ids(newer, older));
		expect(body[1]).toMatchObject({ companyOverrideCount: 1, name: older.name, percentageValue: 200 });
	});

	test("only the platform sees them", async () => {
		expect(await outsiders(list)).toEqual(REFUSED);
	});
});

describe("POST /platform-fees", () => {
	const add = "POST /platform-fees";
	const valid = {
		applicationScope: "order",
		displayMode: "checkout_only",
		fixedValue: 100,
		name: "Taxa de serviço",
		percentageValue: 400,
	};

	test("the new fee is charged to the buyers of every company", async () => {
		const { company, foreign } = panel;
		const created = await superAdmin.call(add, { body: { ...valid, name: "  Taxa   de serviço " } });
		expect(created).toMatchObject({ body: { ...valid, active: true, companyOverrideCount: 0 }, status: 200 });
		expect(await stored(created.body.id)).toMatchObject({ ...valid, active: true, deletedAt: null });
		for (const each of [company, foreign]) expect(charged(each)).toEqual(totals([400, 100]));
	});

	test("an invalid fee or a refused person creates nothing", async () => {
		for (const wrong of [
			{ applicationScope: "cart" },
			{ name: "" },
			{ percentageValue: 10_001 },
			{ fixedValue: -1 },
		])
			expect((await superAdmin.call(add, { body: { ...valid, ...wrong } })).status).toBe(422);
		// A fee of the order only shows at the checkout, and a fee has to charge something.
		for (const wrong of [{ displayMode: "embedded" }, { fixedValue: 0, percentageValue: 0 }])
			expect(await superAdmin.call(add, { body: { ...valid, ...wrong } })).toMatchObject(invalid);
		expect(await outsiders(add, { body: valid })).toEqual(REFUSED);
		expect(await prisma.platformFee.count()).toBe(0);
		expect(charged(panel.company)).toEqual(totals());
	});
});

describe("PATCH /platform-fees/{feeId}", () => {
	const edit = "PATCH /platform-fees/{feeId}";

	test("changes the given fields and what the companies charge", async () => {
		const { id: feeId, name } = await fee({ fixedValue: 50 });
		const params = { feeId };
		expect(await superAdmin.call(edit, { body: { percentageValue: 350 }, params })).toMatchObject({
			body: { fixedValue: 50, name, percentageValue: 350 },
			status: 200,
		});
		expect(await stored(feeId)).toMatchObject({ fixedValue: 50, percentageValue: 350 });
		expect(charged(panel.company)).toEqual(totals([350, 50]));
		await superAdmin.call(edit, { body: { active: false }, params });
		expect(charged(panel.company)).toEqual(totals());
	});

	test("a repeated name is refused with its own code", async () => {
		const { id, name } = await fee();
		expect(
			await superAdmin.call("POST /platform-fees", {
				body: {
					applicationScope: "order",
					displayMode: "checkout_only",
					fixedValue: 100,
					name,
					percentageValue: 400,
				},
			}),
		).toMatchObject({
			body: { error: "PLATFORM_FEE_NAME_TAKEN" },
			status: 409,
		});
		const other = await fee();
		expect(await superAdmin.call(edit, { body: { name }, params: { feeId: other.id } })).toMatchObject({
			body: { error: "PLATFORM_FEE_NAME_TAKEN" },
			status: 409,
		});
	});

	test("an invalid change, a removed fee or a refused person changes nothing", async () => {
		const [kept, removed] = [await fee(), await fee({ deletedAt: new Date() })];
		const params = { feeId: kept.id };
		const body = { percentageValue: 100 };
		expect((await superAdmin.call(edit, { body: { percentageValue: 1.5 }, params })).status).toBe(422);
		for (const wrong of [{ percentageValue: 0 }, { displayMode: "embedded" }])
			expect(await superAdmin.call(edit, { body: wrong, params })).toMatchObject(invalid);
		expect(await superAdmin.call(edit, { body, params: { feeId: removed.id } })).toMatchObject(missing);
		expect(await outsiders(edit, { body, params })).toEqual(REFUSED);
		expect([await stored(kept.id), await stored(removed.id)]).toEqual([kept, removed]);
	});
});

describe("DELETE /platform-fees/{feeId}", () => {
	const remove = "DELETE /platform-fees/{feeId}";

	test("stops charging the fee, keeps its row for the old orders and frees its name", async () => {
		const { id: feeId, name } = await fee();
		const kept = await fee({ percentageValue: 100 });
		expect(await superAdmin.call(remove, { params: { feeId } })).toMatchObject({
			body: { ok: true },
			status: 200,
		});
		expect(await stored(feeId)).toMatchObject({ active: false, deletedAt: expect.any(Date), name });
		expect(await stored(kept.id)).toEqual(kept);
		expect(charged(panel.company)).toEqual(totals([100, 0]));
		const body = { applicationScope: "order", displayMode: "checkout_only", name, percentageValue: 1 };
		expect((await superAdmin.call("POST /platform-fees", { body })).status).toBe(200);
	});

	test("a fee already removed, or a refused person, removes nothing", async () => {
		const [kept, removed] = [await fee(), await fee({ deletedAt: new Date() })];
		expect(await superAdmin.call(remove, { params: { feeId: removed.id } })).toMatchObject(missing);
		expect(await outsiders(remove, { params: { feeId: kept.id } })).toEqual(REFUSED);
		expect([await stored(kept.id), await stored(removed.id)]).toEqual([kept, removed]);
	});
});

describe("exceptions of a fee", () => {
	const list = "GET /platform-fees/{feeId}/companies";
	const save = "PUT /platform-fees/{feeId}/companies/{companyId}";
	const reset = "DELETE /platform-fees/{feeId}/companies/{companyId}";
	const rowOf = async (feeId: string, { id }: { id: string }) =>
		(await superAdmin.call(list, { params: { feeId } })).body.find(
			({ companyId }: { companyId: string }) => companyId === id,
		);

	test("lists every company by name, with what it pays", async () => {
		const { id: feeId } = await fee({ fixedValue: 100 });
		const last = await create.company({ name: "Zulu" });
		const first = await create.company({ name: "Abacate" });
		await prisma.companyFeeOverride.create({
			data: { active: true, companyId: first.id, feeId, percentageOverride: 500 },
		});
		const { body, status } = await superAdmin.call(list, { params: { feeId } });
		expect(status).toBe(200);
		const rows = body.filter(({ companyId }: { companyId: string }) =>
			[first.id, last.id].includes(companyId),
		);
		expect(rows).toEqual([
			{
				active: true,
				companyId: first.id,
				companyName: "Abacate",
				effectiveFixed: 100,
				effectivePercentage: 500,
				fixedOverride: null,
				inherited: false,
				percentageOverride: 500,
			},
			{
				active: true,
				companyId: last.id,
				companyName: "Zulu",
				effectiveFixed: 100,
				effectivePercentage: 200,
				fixedOverride: null,
				inherited: true,
				percentageOverride: null,
			},
		]);
	});

	test("an exception changes or stops the fee of one company, until it inherits again", async () => {
		const { company, foreign } = panel;
		const { id: feeId } = await fee({ fixedValue: 100 });
		const params = { companyId: company.id, feeId };
		const put = (body: object) => superAdmin.call(save, { body, params });
		expect(await put({ active: true, percentageOverride: 500 })).toMatchObject({
			body: { ok: true },
			status: 200,
		});
		expect(await exceptions(feeId)).toMatchObject([
			{ active: true, companyId: company.id, fixedOverride: null, percentageOverride: 500 },
		]);
		expect(charged(company)).toEqual(totals([500, 100]));
		expect(charged(foreign)).toEqual(totals());
		await put({ active: false });
		expect(charged(company)).toEqual(totals());
		expect(await rowOf(feeId, company)).toMatchObject({ active: false, inherited: false });

		await superAdmin.call(save, { body: { active: false }, params: { companyId: foreign.id, feeId } });
		expect(await superAdmin.call(reset, { params })).toMatchObject({ body: { ok: true }, status: 200 });
		expect(charged(company)).toEqual(totals([200, 100]));
		expect(await rowOf(feeId, company)).toMatchObject({ active: true, inherited: true });
		expect(await exceptions(feeId)).toMatchObject([{ companyId: foreign.id }]);
	});

	test("an invalid exception, a removed fee or a refused person changes nothing", async () => {
		const { company } = panel;
		const [{ id: feeId }, removed] = [await fee(), await fee({ deletedAt: new Date() })];
		const params = { companyId: company.id, feeId };
		const gone = { companyId: company.id, feeId: removed.id };
		const body = { active: true, percentageOverride: 300 };
		await superAdmin.call(save, { body, params });
		const before = await exceptions(feeId);
		expect((await superAdmin.call(save, { body: { percentageOverride: 1 }, params })).status).toBe(422);
		expect(
			await superAdmin.call(save, { body: { active: true, percentageOverride: 0 }, params }),
		).toMatchObject(invalid);
		expect(await superAdmin.call(save, { body, params: gone })).toMatchObject(missing);
		expect(await superAdmin.call(list, { params: { feeId: removed.id } })).toMatchObject(missing);
		expect(await outsiders(list, { params })).toEqual(REFUSED);
		expect(await outsiders(save, { body: { active: false }, params })).toEqual(REFUSED);
		expect(await outsiders(reset, { params })).toEqual(REFUSED);
		expect(await exceptions(feeId)).toEqual(before);
		expect(await exceptions(removed.id)).toEqual([]);
		expect(charged(company)).toEqual(totals([300, 0]));
	});
});

describe("fees of a company", () => {
	const defaults = "GET /platform-fees/by-company-defaults";
	const uncovered = "GET /platform-fees/under-covered-companies";
	const read = "GET /platform-fees/by-company/{companyId}";
	const edit = "PUT /platform-fees/by-company/{companyId}";
	const of = ({ id }: { id: string }) => ({ params: { companyId: id } });

	test("the defaults are the ones of SimIntPay", async () => {
		expect(await superAdmin.call(defaults)).toMatchObject({
			body: { costs: [lane(5_000)], lanes: [lane(6_000)] },
			status: 200,
		});
	});

	test("the panel flags the companies whose fees do not cover the acquirer", async () => {
		const { company, foreign } = panel;
		await connect(company.id, { lanes: [lane(9_799)] });
		await connect(foreign.id, { lanes: [lane(9_800)] });
		const unknown = await create.company();
		const { body, status } = await superAdmin.call(uncovered);
		expect(status).toBe(200);
		expect(body).toContain(company.id);
		for (const { id } of [foreign, unknown]) expect(body).not.toContain(id);
	});

	test("shows the fees of the buyer and of the seller, and the cost they have to cover", async () => {
		const { company } = panel;
		const { name } = await fee();
		await connect(company.id, {
			additiveFees: { effective: totals([200, 0]), revision: "0" },
			lanes: [lane(9_000)],
		});
		expect(await superAdmin.call(read, of(company))).toMatchObject({
			body: {
				buyerFeeOverride: null,
				buyerFees: [{ name, percentageValue: 200 }],
				coverage: [{ cost: { ratePpm: 9_800 }, covered: { ratePpm: 29_000 }, rateShortfallPpm: 0 }],
				effectiveTotals: totals([200, 0]),
				mode: "BOTH",
				seller: { lanes: [lane(9_000)], version: "1" },
				underCovered: false,
			},
			status: 200,
		});
	});

	test("the mode, the lanes and the seller fees are saved at SimIntPay, for that company only", async () => {
		const { company, foreign } = panel;
		await fee();
		const body = {
			disabledLanes: ["CREDIT_CARD/2"],
			mode: "SIMINTPAY_ONLY",
			seller: { lanes: [lane(12_000)], version: "1" },
		};
		expect(await superAdmin.call(edit, { ...of(company), body })).toMatchObject({
			body: { ...body, buyerFees: [], seller: { lanes: body.seller.lanes, version: "2" } },
			status: 200,
		});
		expect(provider.get(company.id)).toMatchObject({
			disabledLanes: body.disabledLanes,
			lanes: body.seller.lanes,
			mode: body.mode,
		});
		expect(provider.get(foreign.id)).toEqual(newFees());
	});

	test("totals changed at SimIntPay rule until the platform takes them back", async () => {
		const { company, foreign } = panel;
		const { id: feeId } = await fee();
		// Delivery already wrote its total once, so another revision can only come from SimIntPay.
		await superAdmin.call(edit, { ...of(company), body: { mode: "ADDITIVE_ONLY" } });
		expect(charged(company)).toEqual(totals([200, 0]));
		override(company.id, totals([900, 0]));
		expect((await superAdmin.call(read, of(company))).body).toMatchObject({
			buyerFeeOverride: totals([900, 0]),
			buyerFees: [],
		});
		expect(await exceptions(feeId)).toMatchObject([{ active: false, companyId: company.id }]);
		await superAdmin.call(edit, { ...of(company), body: { mode: "BOTH" } });
		expect(charged(company)).toEqual(totals([900, 0]));

		const body = { releaseBuyerFeeOverride: true };
		expect(await superAdmin.call(edit, { ...of(company), body })).toMatchObject({
			body: { buyerFeeOverride: null },
			status: 200,
		});
		await superAdmin.call("DELETE /platform-fees/{feeId}/companies/{companyId}", {
			params: { companyId: company.id, feeId },
		});
		expect(charged(company)).toEqual(totals([200, 0]));
		expect(charged(foreign)).toEqual(totals());
	});

	test("invalid data or a refused person changes nothing", async () => {
		const { company } = panel;
		const asked = panel.api.backend.simpay.requests.length;
		for (const body of [
			{ mode: "FREE" },
			{ disabledLanes: ["PIX"] },
			{ seller: { lanes: [lane(1_000_001)], version: "1" } },
			{ seller: { lanes: [lane(100, "BOLETO")], version: "1" } },
		])
			expect((await superAdmin.call(edit, { ...of(company), body })).status).toBe(422);
		const body = { mode: "SIMINTPAY_ONLY" };
		expect(await outsiders(edit, { ...of(company), body })).toEqual(REFUSED);
		for (const name of [defaults, uncovered]) expect(await outsiders(name)).toEqual(REFUSED);
		expect(await outsiders(read, of(company))).toEqual(REFUSED);
		expect(panel.api.backend.simpay.requests).toHaveLength(asked);
		expect(provider.get(company.id)).toEqual(newFees());
	});
});

test("a company that does not exist gets no exception", async () => {
	const { id: feeId } = await fee();
	const answered = await superAdmin.call("PUT /platform-fees/{feeId}/companies/{companyId}", {
		body: { active: false },
		params: { companyId: "nenhuma", feeId },
	});
	expect(answered).toMatchObject({ body: { error: "COMPANY_NOT_FOUND_FOR_FEES" }, status: 404 });
	expect(await exceptions(feeId)).toEqual([]);
});
