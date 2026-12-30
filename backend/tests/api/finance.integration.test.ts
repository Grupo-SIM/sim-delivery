import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import type { Caller, CallOptions } from "../support/api";
import * as create from "../support/factories";
import { prisma } from "../support/factories";
import type { ReceivedRequest } from "../support/fakes";
import { type Panel, startPanel } from "../support/panel";
import { useSimIntPay } from "../support/simintpay";

const SECRET = "withdrawal-webhook-secret-with-32-chars";
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0, 255, 10]);

let panel: Panel;
/** Owns only `panel.unit`. */
let unitOwner: Caller;
let stranger: { id: string };
beforeAll(async () => {
	panel = await startPanel({ variables: { SIMPAY_WEBHOOK_SECRET: SECRET } });
	unitOwner = await panel.api.as("unitOwner", { units: [panel.unit] });
	stranger = await create.staff(panel.foreign, "owner");
	useSimIntPay(panel.api);
	const { simpay } = panel.api.backend;
	const { reply } = simpay;
	simpay.reply = request => (request.path.includes("/finance/") ? finance(request) : reply(request));
}, 90_000);
afterAll(() => panel?.stop());

interface Provided {
	amountCents: number;
	createdAt: string;
	document: string;
	feeCents: number;
	grossAmountCents: number;
	id: string;
	pixKey: string;
	receiptAvailable: boolean;
	rejectionReason: string | null;
	requestId: string;
	status: string;
	updatedAt: string;
}
/** Withdrawals SimIntPay keeps, by company, and what each document sold. Each one costs R$ 2,00 plus 1%. */
const provider = {
	/** `down` answers nothing; `lost` does what was asked, but the answer never arrives. */
	failure: null as "down" | "lost" | null,
	sold: new Map<string, number>(),
	withdrawals: new Map<string, Provided[]>(),
};
const NOW = new Date("2026-12-20T12:00:00Z");
beforeEach(async () => {
	const { company, otherUnit, unit } = panel;
	await prisma.withdrawal.deleteMany();
	await prisma.company.update({
		data: { cnpjSource: "UNIT", withdrawalMinimumCents: null },
		where: { id: company.id },
	});
	provider.failure = null;
	provider.withdrawals.clear();
	provider.sold = new Map([
		[unit.cnpj!, 50_000],
		[otherUnit.cnpj!, 70_000],
		[company.cnpj!, 90_000],
	]);
	panel.api.backend.simpay.requests.length = 0;
});

const cost = (gross: number) => 200 + Math.round(gross / 100);
const known = (companyId: string) => provider.withdrawals.get(companyId) ?? [];
const balance = (companyId: string, document: string) =>
	known(companyId)
		.filter(row => row.document === document && row.status !== "REJECTED")
		.reduce((left, row) => left - row.grossAmountCents, provider.sold.get(document) ?? 0);

function finance({ body, method, path, query }: ReceivedRequest) {
	const [, companyId, action, id, file] =
		/\/merchants\/([^/]+)\/finance\/(summary|withdrawals)(?:\/([^/]+))?(\/receipt)?$/.exec(path)!;
	if (provider.failure === "down") return undefined;
	if (action === "summary") {
		const documents = query.document ? [query.document] : [...provider.sold.keys()];
		const available = documents.reduce((sum, document) => sum + balance(companyId!, document), 0);
		return {
			availableBalanceCents: available,
			blockReason: null,
			canRequest: available > 0,
			feePolicy: { fixedCents: 200, rate: 0.01 },
			processingCount: 0,
			processingGrossCents: 0,
		};
	}
	if (id === "quote") {
		const gross = Number(body!.amountCents);
		return { feeCents: cost(gross), grossAmountCents: gross, netAmountCents: gross - cost(gross) };
	}
	if (method === "POST") {
		const answer = withdraw(companyId!, body!);
		return provider.failure === "lost" ? undefined : answer;
	}
	const rows = known(companyId!);
	if (!id) {
		const [page, limit] = [Number(query.page), Number(query.limit)];
		return {
			data: rows.toReversed().slice((page - 1) * limit, page * limit),
			meta: { limit, page, total: rows.length, totalPages: Math.ceil(rows.length / limit) },
		};
	}
	const found = rows.find(row => row.id === id);
	if (!found || (file && !found.receiptAvailable))
		return Response.json({ message: "não encontrado" }, { status: 404 });
	return file ? new Response(PDF, { headers: { "content-type": "application/pdf" } }) : found;
}
function withdraw(companyId: string, body: Record<string, unknown>) {
	const [gross, document] = [Number(body.amountCents), String(body.document)];
	const repeated = known(companyId).find(row => row.requestId === body.idempotencyKey);
	if (repeated) return repeated;
	if (gross > balance(companyId, document))
		return Response.json({ message: "saldo insuficiente" }, { status: 400 });
	const created: Provided = {
		amountCents: gross - cost(gross),
		createdAt: NOW.toISOString(),
		document,
		feeCents: cost(gross),
		grossAmountCents: gross,
		id: `wd-${crypto.randomUUID()}`,
		pixKey: String(body.pixKey),
		receiptAvailable: false,
		rejectionReason: null,
		requestId: String(body.idempotencyKey),
		status: "PENDING",
		updatedAt: NOW.toISOString(),
	};
	provider.withdrawals.set(companyId, [...known(companyId), created]);
	return created;
}

const wallet = "GET /finance/wallet";
const quote = "POST /finance/withdrawals/quote";
const ask = "POST /finance/withdrawals";
const list = "GET /finance/withdrawals";
const read = "GET /finance/withdrawals/{withdrawalId}";
const receipt = "GET /finance/withdrawals/{withdrawalId}/receipt";
const stored = (id: string) => prisma.withdrawal.findUniqueOrThrow({ where: { id } });
/** A withdrawal of a unit, as the panel makes it. */
async function requested({ id: unitId } = panel.unit, grossAmountCents = 10_000) {
	const { body } = await panel.owner.call(ask, { body: { grossAmountCents, unitId } });
	return stored(body.id);
}
/** One of the other company, known to SimIntPay. */
const foreignWithdrawal = () =>
	prisma.withdrawal.create({
		data: {
			cnpj: panel.foreignUnit.cnpj,
			companyId: panel.foreign.id,
			externalWithdrawalId: `wd-${crypto.randomUUID()}`,
			grossAmountCents: 5000,
			pixKey: "x",
			requestedById: stranger.id,
			status: "PENDING",
			unitId: panel.foreignUnit.id,
		},
	});
const refusal = (error: string, status: number) => ({ body: { error }, status });
const offline = refusal("WITHDRAWAL_PROVIDER_ERROR", 502);
const missing = refusal("WITHDRAWAL_NOT_FOUND", 404);
const invalidTarget = refusal("WITHDRAWAL_INVALID_CNPJ", 400);
/** Nobody signed in and everyone who does not deal with the money. */
const outsiders = (name: string, request: CallOptions = {}) =>
	panel.statuses(name, request, panel.manager, panel.attendant, panel.courier, panel.customer);
const REFUSED = [401, 403, 403, 403, 403];
/** What reached the wallets of SimIntPay. */
const sent = () => panel.api.backend.simpay.requests.filter(({ path }) => path.includes("/finance/"));

describe("GET /finance/wallet", () => {
	const target = (unit: Panel["unit"], availableBalanceCents: number) => ({
		availableBalanceCents,
		canRequest: true,
		cnpj: unit.cnpj,
		label: unit.name,
		unitId: unit.id,
	});

	test("each unit with a document is a target with its own balance", async () => {
		const { company, foreignUnit, otherUnit, owner, unit } = panel;
		await create.unit(company, { cnpj: null });
		await requested(unit, 20_000);
		await foreignWithdrawal();
		const { body, status } = await owner.call(wallet);
		expect({ body, status }).toMatchObject({
			body: {
				availableBalanceCents: 100_000,
				canRequest: true,
				configured: true,
				feePolicy: { fixedCents: 200, percentBasisPoints: 100 },
				processingCount: 1,
				processingGrossCents: 20_000,
			},
			status: 200,
		});
		expect(body.documents).toHaveLength(2);
		expect(body.documents).toEqual(expect.arrayContaining([target(unit, 30_000), target(otherUnit, 70_000)]));
		expect(JSON.stringify(body)).not.toContain(foreignUnit.cnpj!);
	});

	test("the owner of a unit, or who chooses one, sees only its balance and requests", async () => {
		const { foreignUnit, otherUnit, owner, unit } = panel;
		await requested(otherUnit, 5000);
		const mine = {
			availableBalanceCents: 50_000,
			documents: [target(unit, 50_000)],
			processingCount: 0,
			processingGrossCents: 0,
		};
		expect((await unitOwner.call(wallet)).body).toMatchObject(mine);
		expect((await owner.call(wallet, { query: { unitId: unit.id } })).body).toMatchObject(mine);
		expect((await owner.call(wallet, { query: { unitId: foreignUnit.id } })).body).toMatchObject({
			availableBalanceCents: 0,
			canRequest: false,
			documents: [],
		});
	});

	test("with the document of the company, it is the only target", async () => {
		const { company, owner } = panel;
		await prisma.company.update({ data: { cnpjSource: "COMPANY" }, where: { id: company.id } });
		expect((await owner.call(wallet)).body.documents).toMatchObject([{ cnpj: company.cnpj, unitId: null }]);
	});

	test("who does not deal with the money, or not with that unit, is refused", async () => {
		expect(await outsiders(wallet)).toEqual(REFUSED);
		const query = { unitId: panel.otherUnit.id };
		expect((await unitOwner.call(wallet, { query })).status).toBe(403);
		expect(sent()).toEqual([]);
		provider.failure = "down";
		expect(await panel.owner.call(wallet)).toMatchObject(offline);
	});
});

describe("POST /finance/withdrawals/quote", () => {
	test("answers the cost of SimIntPay without asking for the money", async () => {
		const answered = await unitOwner.call(quote, { body: { grossAmountCents: 10_000 } });
		expect(answered).toMatchObject({
			body: { feeCents: 300, grossAmountCents: 10_000, netAmountCents: 9700 },
			status: 200,
		});
		expect(await prisma.withdrawal.count()).toBe(0);
	});

	test("the minimum of the company is accepted exactly", async () => {
		const { company, owner } = panel;
		await prisma.company.update({ data: { withdrawalMinimumCents: 5000 }, where: { id: company.id } });
		expect((await owner.call(quote, { body: { grossAmountCents: 5000 } })).status).toBe(200);
		expect(await owner.call(quote, { body: { grossAmountCents: 4999 } })).toMatchObject(
			refusal("WITHDRAWAL_AMOUNT_BELOW_MINIMUM", 422),
		);
	});

	test("an invalid value or a refused person is not quoted", async () => {
		for (const grossAmountCents of [0, -1, 10.5, "mil"])
			expect((await panel.owner.call(quote, { body: { grossAmountCents } })).status).toBe(422);
		expect(await outsiders(quote, { body: { grossAmountCents: 10_000 } })).toEqual(REFUSED);
		expect(sent()).toEqual([]);
	});
});

describe("POST /finance/withdrawals", () => {
	test("the owner of the unit withdraws to its document, whatever Pix key is sent", async () => {
		const { company, unit } = panel;
		const answered = await unitOwner.call(ask, {
			body: { grossAmountCents: 10_000, pixKey: "chave-de-outro", unitId: unit.id },
		});
		const saved = {
			cnpj: unit.cnpj,
			feeCents: 300,
			grossAmountCents: 10_000,
			netAmountCents: 9700,
			pixKey: unit.cnpj,
			status: "PENDING",
			unitId: unit.id,
		};
		expect(answered).toMatchObject({ body: { ...saved, receiptAvailable: false }, status: 200 });
		const { id } = answered.body;
		const [made] = known(company.id);
		expect(await stored(id)).toMatchObject({
			...saved,
			companyId: company.id,
			externalWithdrawalId: made!.id,
			requestedById: (unitOwner as Awaited<ReturnType<Panel["api"]["as"]>>).user.id,
		});
		expect(sent().map(({ body }) => body)).toEqual([
			{
				amountCents: 10_000,
				document: unit.cnpj,
				idempotencyKey: id,
				includeUnattributed: false,
				pixKey: unit.cnpj,
			},
		]);
	});

	test("two requests at once are two withdrawals, and never more than the balance", async () => {
		const { company, owner, unit } = panel;
		const body = { grossAmountCents: 30_000, unitId: unit.id };
		const answers = await Promise.all([owner.call(ask, { body }), owner.call(ask, { body })]);
		expect(answers.map(({ status }) => status).sort()).toEqual([200, 502]);
		expect(known(company.id)).toHaveLength(1);
		expect(await prisma.withdrawal.count({ where: { status: "PENDING" } })).toBe(1);
		expect(new Set(sent().map(({ body: asked }) => asked!.idempotencyKey)).size).toBe(2);
	});

	test("a definitive provider refusal is stored as rejected, not left sending", async () => {
		const { owner, unit } = panel;
		const answer = await owner.call(ask, { body: { grossAmountCents: 999_999, unitId: unit.id } });
		expect(answer).toMatchObject(offline);
		const [local] = await prisma.withdrawal.findMany({ orderBy: { createdAt: "desc" } });
		expect(local).toMatchObject({ rejectionReason: "saldo insuficiente", status: "REJECTED" });
	});

	test("one whose answer was lost is found again by the history, without a second withdrawal", async () => {
		const { company, owner, unit } = panel;
		provider.failure = "lost";
		const body = { grossAmountCents: 10_000, unitId: unit.id };
		expect(await owner.call(ask, { body })).toMatchObject(offline);
		const [local] = await prisma.withdrawal.findMany();
		expect(local).toMatchObject({ externalWithdrawalId: null, status: "submitting" });
		provider.failure = null;
		expect((await owner.call(list)).body.items).toMatchObject([
			{ externalWithdrawalId: known(company.id)[0]!.id, id: local!.id, status: "PENDING" },
		]);
		expect(await stored(local!.id)).toMatchObject({ netAmountCents: 9700, status: "PENDING" });
		expect(known(company.id)).toHaveLength(1);
	});

	test("an invalid value or target asks for nothing", async () => {
		const { company, foreignUnit, owner, unit } = panel;
		const incomplete = await create.unit(company, { cnpj: null });
		const body = { grossAmountCents: 10_000, unitId: unit.id };
		for (const grossAmountCents of [0, -1, 10.5, undefined])
			expect((await owner.call(ask, { body: { ...body, grossAmountCents } })).status).toBe(422);
		// Per unit, the company has no balance of its own to withdraw.
		for (const unitId of [foreignUnit.id, incomplete.id, "nenhuma", null])
			expect(await owner.call(ask, { body: { ...body, unitId } })).toMatchObject(invalidTarget);
		await prisma.company.update({ data: { withdrawalMinimumCents: 10_001 }, where: { id: company.id } });
		expect(await owner.call(ask, { body })).toMatchObject(refusal("WITHDRAWAL_AMOUNT_BELOW_MINIMUM", 422));
		expect(await prisma.withdrawal.count()).toBe(0);
		expect(sent()).toEqual([]);
	});

	test("nobody withdraws from a unit not assigned, nor who does not deal with the money", async () => {
		const { otherUnit, unit } = panel;
		const body = { grossAmountCents: 10_000, unitId: unit.id };
		for (const unitId of [otherUnit.id, null, undefined])
			expect((await unitOwner.call(ask, { body: { ...body, unitId } })).status).toBe(403);
		expect(await outsiders(ask, { body })).toEqual(REFUSED);
		expect(await prisma.withdrawal.count()).toBe(0);
		expect(sent()).toEqual([]);
	});
});

describe("GET /finance/withdrawals", () => {
	test("pages the history from the newest, with the reason of a refusal", async () => {
		const { company, owner, unit } = panel;
		const rows = [await requested(unit, 1000), await requested(unit, 2000), await requested(unit, 3000)];
		await foreignWithdrawal();
		Object.assign(known(company.id)[2]!, { rejectionReason: "Conta encerrada", status: "REJECTED" });
		const first = await owner.call(list, { query: { page: 1, pageSize: 2 } });
		expect(first).toMatchObject({
			body: {
				items: [
					{ id: rows[2]!.id, rejectionReason: "Conta encerrada", status: "REJECTED" },
					{ id: rows[1]!.id, rejectionReason: null, status: "PENDING" },
				],
				meta: { page: 1, pageSize: 2, totalItems: 3, totalPages: 2 },
			},
			status: 200,
		});
		const second = await owner.call(list, { query: { page: 2, pageSize: 2 } });
		expect(second.body.items).toMatchObject([{ grossAmountCents: 1000, id: rows[0]!.id }]);
		expect(await stored(rows[2]!.id)).toMatchObject({ status: "REJECTED" });
	});

	test("the owner of a unit, or who chooses one, sees only its withdrawals", async () => {
		const { foreignUnit, otherUnit, owner, unit } = panel;
		const [mine] = [await requested(unit), await requested(otherUnit)];
		await foreignWithdrawal();
		const seen = async (caller: Caller, query = {}) => {
			const { body } = await caller.call(list, { query });
			return [body.items.map(({ id }: { id: string }) => id), body.meta.totalItems];
		};
		expect(await seen(unitOwner)).toEqual([[mine.id], 1]);
		expect(await seen(owner, { unitId: unit.id })).toEqual([[mine.id], 1]);
		expect(await seen(owner, { unitId: foreignUnit.id })).toEqual([[], 0]);
		expect((await unitOwner.call(list, { query: { unitId: otherUnit.id } })).status).toBe(403);
	});

	test("stays readable while SimIntPay is down, for whom may read it", async () => {
		const { id } = await requested();
		provider.failure = "down";
		expect((await panel.owner.call(list)).body.items).toMatchObject([{ id, status: "PENDING" }]);
		for (const query of [{ page: 0 }, { pageSize: 101 }, { page: "um" }])
			expect((await panel.owner.call(list, { query })).status).toBe(422);
		expect(await outsiders(list)).toEqual(REFUSED);
	});
});

describe("one withdrawal", () => {
	const of = ({ id }: { id: string }) => ({ params: { withdrawalId: id } });

	test("is shown as SimIntPay has it now, and its receipt is downloaded as it is", async () => {
		const { company } = panel;
		const mine = await requested();
		expect(await unitOwner.call(receipt, of(mine))).toMatchObject(
			refusal("WITHDRAWAL_RECEIPT_NOT_FOUND", 404),
		);
		Object.assign(known(company.id)[0]!, { receiptAvailable: true, status: "COMPLETED" });
		expect(await unitOwner.call(read, of(mine))).toMatchObject({
			body: { id: mine.id, receiptAvailable: true, status: "COMPLETED" },
			status: 200,
		});
		expect(await stored(mine.id)).toMatchObject({ status: "COMPLETED" });
		const { response, status } = await unitOwner.call(receipt, of(mine));
		expect(status).toBe(200);
		expect(new Uint8Array(await response.arrayBuffer())).toEqual(PDF);
		const headers = ["content-type", "content-disposition", "cache-control", "x-content-type-options"];
		expect(headers.map(name => response.headers.get(name))).toEqual([
			"application/pdf",
			"attachment",
			"private, no-store",
			"nosniff",
		]);
	});

	test("while SimIntPay is down the last state is shown, and the receipt says so", async () => {
		const mine = await requested();
		provider.failure = "down";
		expect(await panel.owner.call(read, of(mine))).toMatchObject({
			body: { id: mine.id, status: "PENDING" },
			status: 200,
		});
		expect(await panel.owner.call(receipt, of(mine))).toMatchObject(offline);
	});

	test.each([read, receipt])("%s does not reach other companies nor units", async name => {
		const { otherUnit, owner, unit } = panel;
		const [mine, theirs, strange] = [
			await requested(unit),
			await requested(otherUnit),
			await foreignWithdrawal(),
		];
		for (const row of [strange, { id: "nenhum" }])
			expect(await owner.call(name, of(row))).toMatchObject(missing);
		expect(await unitOwner.call(name, of(theirs))).toMatchObject(missing);
		expect(await outsiders(name, of(mine))).toEqual(REFUSED);
		expect(await stored(strange.id)).toEqual(strange);
	});
});

describe("POST /finance/withdrawals/webhooks/simintpay", () => {
	const post = "POST /finance/withdrawals/webhooks/simintpay";
	type Local = Awaited<ReturnType<typeof stored>>;
	const event = (local: Local, data: object = {}) => ({
		eventId: crypto.randomUUID(),
		externalMerchantId: local.companyId,
		rejectionReason: null,
		requestId: local.id,
		status: "COMPLETED",
		updatedAt: new Date(NOW.getTime() + 60_000).toISOString(),
		withdrawalId: local.externalWithdrawalId,
		...data,
	});
	const sign = (text: string, secret = SECRET) => createHmac("sha256", secret).update(text).digest("hex");
	/** As SimIntPay sends it: the signature is over the text of the body. */
	const notify = (body: object, signature: string | null = sign(JSON.stringify(body))) =>
		panel.visitor.call(post, {
			body: JSON.stringify(body),
			headers: {
				"content-type": "application/json",
				...(signature === null ? {} : { "x-simpay-signature": signature }),
			},
		});
	const events = ({ id }: Local) => prisma.withdrawalStatusEvent.findMany({ where: { withdrawalId: id } });

	test("a signed event settles the withdrawal, once however many times it comes", async () => {
		const [local, other] = [await requested(), await requested()];
		const completed = event(local);
		const answers = await Promise.all([notify(completed), notify(completed), notify(completed)]);
		answers.push(await notify(completed));
		expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
		expect(await stored(local.id)).toMatchObject({ status: "COMPLETED" });
		expect(await events(local)).toMatchObject([{ fromStatus: "PENDING", toStatus: "COMPLETED" }]);
		expect(await stored(other.id)).toEqual(other);
	});

	test("a refusal arrives with its reason, and nothing undoes a final status", async () => {
		const local = await requested();
		await notify(event(local, { rejectionReason: "Conta encerrada", status: "REJECTED" }));
		const refused = await stored(local.id);
		expect(refused).toMatchObject({ rejectionReason: "Conta encerrada", status: "REJECTED" });
		const later = new Date(NOW.getTime() + 120_000).toISOString();
		expect((await notify(event(local, { updatedAt: later }))).status).toBe(200);
		expect(await stored(local.id)).toEqual(refused);
	});

	test("a valid event with a new field is accepted because the signature covers the original text", async () => {
		const local = await requested();
		const body = { ...event(local), futureField: "kept" };
		expect((await notify(body)).status).toBe(200);
		expect(await stored(local.id)).toMatchObject({ status: "COMPLETED" });
	});

	test("an event older than the known state changes nothing", async () => {
		const local = await requested();
		const updatedAt = new Date(NOW.getTime() - 60_000).toISOString();
		expect((await notify(event(local, { updatedAt }))).status).toBe(200);
		expect(await stored(local.id)).toEqual(local);
		expect(await events(local)).toEqual([]);
	});

	test("what is not signed, or was changed after it, is refused and changes nothing", async () => {
		const local = await requested();
		const valid = event(local);
		const signature = sign(JSON.stringify(valid));
		for (const [body, forged] of [
			[valid, null],
			[valid, ""],
			[valid, "0".repeat(64)],
			[valid, sign(JSON.stringify(valid), "outro-segredo")],
			[{ ...valid, status: "REJECTED" }, signature],
			[{ ...valid, requestId: null }, signature],
		] as const)
			expect(await notify(body, forged)).toMatchObject(refusal("WITHDRAWAL_WEBHOOK_UNAUTHORIZED", 401));
		expect((await notify({ ...valid, status: "PAID" })).status).toBe(422);
		expect(await stored(local.id)).toEqual(local);
		expect(await events(local)).toEqual([]);
	});

	test("an event about one company never reaches the withdrawal of another", async () => {
		const [local, strange] = [await requested(), await foreignWithdrawal()];
		const mixed = [
			event(strange, { externalMerchantId: panel.company.id }),
			event(strange, { externalMerchantId: panel.company.id, requestId: null }),
			event(local, { withdrawalId: strange.externalWithdrawalId }),
		];
		for (const body of mixed) expect((await notify(body)).status).toBe(200);
		expect([await stored(local.id), await stored(strange.id)]).toEqual([local, strange]);
	});
});
