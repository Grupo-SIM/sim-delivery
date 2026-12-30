import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Caller } from "../support/api";
import * as create from "../support/factories";
import { cnpj, prisma } from "../support/factories";
import type { ReceivedRequest } from "../support/fakes";
import { ids, listed, type Panel, startPanel } from "../support/panel";
import { until } from "../support/server";
import { useSimIntPay } from "../support/simintpay";

let panel: Panel;
let superAdmin: Caller;
let answer: (request: ReceivedRequest) => unknown;
beforeAll(async () => {
	panel = await startPanel();
	superAdmin = await panel.api.as("superAdmin");
	useSimIntPay(panel.api);
	const { reply } = panel.api.backend.simpay;
	// Until it has an owner, the platform of a company is only reserved.
	answer = request =>
		request.method === "PUT" && /^\/platform-registrations\/[^/]+$/.test(request.path)
			? { id: `reservation-of-${request.path.split("/")[2]}`, status: "PENDING_OWNER" }
			: reply(request);
}, 90_000);
beforeEach(() => {
	panel.api.backend.simpay.reply = answer;
	panel.api.backend.simpay.requests.length = 0;
});
afterAll(() => panel?.stop());

const slug = () => `nova-${crypto.randomUUID().slice(0, 8)}`;
const email = () => `${crypto.randomUUID()}@example.test`;
const stored = (id: string) => prisma.company.findUnique({ where: { id } });
const integration = (companyId: string) =>
	prisma.companySimpayIntegration.findUnique({ where: { companyId } });
const missing = { body: { error: "COMPANY_NOT_FOUND" }, status: 404 };
const offline = { body: { error: "WITHDRAWAL_PROVIDER_ERROR" }, status: 502 };
/** What reached SimIntPay about the company. */
const sent = ({ id }: { id: string }) =>
	panel.api.backend.simpay.requests
		.filter(({ path }) => path.includes(id))
		.map(({ body, method, path }) => ({ body, method, path }));

describe("GET /companies", () => {
	const list = "GET /companies";

	test("the platform sees every company, the newest first", async () => {
		const old = await create.company({ createdAt: new Date("2026-01-01") });
		const recent = await create.company({ createdAt: new Date("2026-02-01") });
		const { body, status } = await superAdmin.call(list);
		expect(status).toBe(200);
		expect(listed(body, recent, old, panel.company)).toEqual(ids(panel.company, recent, old));
		expect(body.find(({ id }: { id: string }) => id === old.id)).toMatchObject({
			name: old.name,
			siteUrl: old.siteUrl,
			slug: old.slug,
		});
	});

	test("nobody else sees them", async () => {
		const { customer, manager, owner, statuses } = panel;
		expect(await statuses(list, {}, owner, manager, customer)).toEqual([401, 403, 403, 403]);
	});
});

describe("POST /companies", () => {
	const add = "POST /companies";

	test("creates the company and reserves its platform, without inventing an owner", async () => {
		const body = {
			apiUrl: "https://api.nova.test",
			name: "Empresa Nova",
			ownerEmail: "Dona@Example.test",
			packageName: `com.nova.${crypto.randomUUID().slice(0, 8)}`,
			siteUrl: "https://nova.test",
			slug: slug(),
		};
		const created = await superAdmin.call(add, { body });
		const saved = { ...body, ownerEmail: "dona@example.test" };
		expect(created).toMatchObject({ body: saved, status: 200 });
		const { id } = created.body;
		expect(await stored(id)).toMatchObject(saved);
		expect(sent({ id })).toEqual([
			{
				body: { legalName: body.name, slug: body.slug },
				method: "PUT",
				path: `/platform-registrations/${id}`,
			},
		]);
		expect(await integration(id)).toMatchObject({ encryptedAccessToken: null, status: "PENDING_OWNER" });
		expect(await prisma.user.count({ where: { companyId: id } })).toBe(0);
	});

	test("after SimIntPay fails, only the same data resumes the company, until it has an owner", async () => {
		const { simpay } = panel.api.backend;
		const body = { name: "Retomada", slug: slug() };
		simpay.reply = () => undefined;
		expect(await superAdmin.call(add, { body })).toMatchObject(offline);
		const { id } = await prisma.company.findUniqueOrThrow({ where: { slug: body.slug } });
		expect(await integration(id)).toBeNull();
		simpay.reply = answer;
		const taken = { body: { error: "SLUG_TAKEN" }, status: 409 };
		expect(await superAdmin.call(add, { body: { ...body, name: "Outra" } })).toMatchObject(taken);
		expect(await superAdmin.call(add, { body })).toMatchObject({ body: { id }, status: 200 });
		expect(await integration(id)).toMatchObject({ status: "PENDING_OWNER" });
		await create.staff({ id }, "owner");
		expect(await superAdmin.call(add, { body })).toMatchObject(taken);
		expect(await stored(id)).toMatchObject({ name: "Retomada" });
	});

	test("a package name already used by another company is refused", async () => {
		const packageName = `com.unico.${crypto.randomUUID().slice(0, 8)}`;
		const first = await superAdmin.call(add, { body: { name: "Primeira", packageName, slug: slug() } });
		expect(first.status).toBe(200);
		expect(
			await superAdmin.call(add, { body: { name: "Segunda", packageName, slug: slug() } }),
		).toMatchObject({ body: { error: "PACKAGE_NAME_TAKEN" }, status: 409 });
		const other = await create.company({ packageName: `com.outra.${crypto.randomUUID().slice(0, 8)}` });
		expect(
			await superAdmin.call("PATCH /companies/{companyId}", {
				body: { packageName },
				params: { companyId: other.id },
			}),
		).toMatchObject({ body: { error: "PACKAGE_NAME_TAKEN" }, status: 409 });
	});

	test("invalid data or a refused person creates nothing", async () => {
		const { manager, owner, statuses } = panel;
		const before = await prisma.company.count();
		const valid = { name: "Inválida", slug: slug() };
		for (const change of [
			{ name: "" },
			{ slug: "Com Espaço" },
			{ slug: "" },
			{ siteUrl: "https://nova.test/caminho" },
			{ apiUrl: "nova.test" },
			{ ownerEmail: "dona" },
		])
			expect((await superAdmin.call(add, { body: { ...valid, ...change } })).status).toBe(422);
		expect(await statuses(add, { body: valid }, owner, manager)).toEqual([401, 403, 403]);
		expect(await prisma.company.count()).toBe(before);
	});
});

describe("PATCH /companies/{companyId}", () => {
	const edit = "PATCH /companies/{companyId}";

	test("changes the given fields of that company, and clears the email of the owner", async () => {
		const company = await create.company({ apiUrl: "https://api.antiga.test", ownerEmail: "a@example.test" });
		const body = { name: "Renomeada", ownerEmail: null, siteUrl: "https://renomeada.test", slug: slug() };
		const other = await stored(panel.foreign.id);
		const params = { companyId: company.id };
		expect(await superAdmin.call(edit, { body, params })).toMatchObject({ body, status: 200 });
		expect(await stored(company.id)).toMatchObject({
			...body,
			apiUrl: company.apiUrl,
			cnpj: company.cnpj,
		});
		expect(await stored(panel.foreign.id)).toEqual(other);
	});

	test("invalid data, a slug in use, an unknown company or a refused person changes nothing", async () => {
		const { company, foreign, owner, statuses } = panel;
		const before = [await stored(company.id), await stored(foreign.id)];
		const params = { companyId: company.id };
		const body = { name: "Tomada" };
		for (const wrong of [{ name: "" }, { slug: "Com Espaço" }, { siteUrl: "sem-protocolo" }])
			expect((await superAdmin.call(edit, { body: wrong, params })).status).toBe(422);
		expect(await superAdmin.call(edit, { body: { slug: foreign.slug }, params })).toMatchObject({
			body: { error: "SLUG_TAKEN" },
			status: 409,
		});
		expect(await superAdmin.call(edit, { body, params: { companyId: "nenhuma" } })).toMatchObject(missing);
		expect(await statuses(edit, { body, params }, owner)).toEqual([401, 403]);
		expect([await stored(company.id), await stored(foreign.id)]).toEqual(before);
	});
});

describe("POST /companies/{companyId}/owner", () => {
	const add = "POST /companies/{companyId}/owner";
	const owners = (companyId: string) =>
		prisma.user.findMany({ orderBy: { createdAt: "asc" }, where: { companyId, role: "owner" } });

	test("the first owner opens the wallet and signs in with the given password", async () => {
		const company = await create.company({ cnpj: null });
		const address = email();
		const answered = await superAdmin.call(add, {
			body: { email: address.toUpperCase(), password: "senha-da-dona" },
			params: { companyId: company.id },
		});
		expect(answered).toMatchObject({
			body: { email: address, name: company.name, role: "owner", unitIds: [] },
			status: 200,
		});
		expect(await owners(company.id)).toMatchObject([{ email: address, id: answered.body.id }]);
		expect(sent(company)).toEqual([
			{
				body: {
					clientStatus: "APPROVED",
					cnpj: null,
					email: address,
					legalName: company.name,
					password: "senha-da-dona",
					slug: company.slug,
				},
				method: "PUT",
				path: `/platform-registrations/${company.id}/owner`,
			},
		]);
		expect(await stored(company.id)).toMatchObject({ simpayMerchantId: `merchant-${company.id}` });
		const connection = await integration(company.id);
		expect(connection).toMatchObject({ status: "READY" });
		expect(JSON.stringify(connection)).not.toContain(`token-${company.id}`);
		expect((await panel.api.signIn(address, "senha-da-dona")).cookie).toBeTruthy();
		expect(panel.api.backend.mail.mails.filter(({ to }) => to === address)).toEqual([]);
	});

	test("without a password the owner gets a link to define it, at the site of the company", async () => {
		const { mails } = panel.api.backend.mail;
		const company = await create.company();
		const address = email();
		const { body, status } = await superAdmin.call(add, {
			body: { email: address },
			params: { companyId: company.id },
		});
		expect({ body, status }).toMatchObject({ body: { email: address, role: "owner" }, status: 200 });
		const { content } = await until("the link", () => mails.find(({ to }) => to === address));
		expect(content).toContain(`${company.siteUrl}/reset-password?token=`);
		expect(sent(company)).toMatchObject([{ body: { email: address } }]);
	});

	test("the next owner does not replace the wallet of the first", async () => {
		const company = await create.company({ simpayMerchantId: "merchant-of-the-first" });
		await create.staff(company, "owner");
		const { status } = await superAdmin.call(add, {
			body: { email: email(), password: "senha-da-dona" },
			params: { companyId: company.id },
		});
		expect(status).toBe(200);
		expect(await owners(company.id)).toHaveLength(2);
		expect(sent(company)).toEqual([]);
		expect(await stored(company.id)).toMatchObject({ simpayMerchantId: "merchant-of-the-first" });
	});

	test("after SimIntPay fails, the same owner resumes without a second account", async () => {
		const company = await create.company();
		const request = {
			body: { email: email(), password: "senha-da-dona" },
			params: { companyId: company.id },
		};
		panel.api.backend.simpay.reply = () => undefined;
		expect(await superAdmin.call(add, request)).toMatchObject(offline);
		expect(await stored(company.id)).toMatchObject({ simpayMerchantId: null });
		const [first] = await owners(company.id);
		panel.api.backend.simpay.reply = answer;
		expect(await superAdmin.call(add, request)).toMatchObject({ body: { id: first!.id }, status: 200 });
		expect(await owners(company.id)).toHaveLength(1);
		expect(await stored(company.id)).toMatchObject({ simpayMerchantId: `merchant-${company.id}` });
	});

	test("invalid data, an email in use, an unknown company or a refused person creates no owner", async () => {
		const { customer, foreign, owner, statuses } = panel;
		const company = await create.company();
		const strange = await create.staff(foreign, "owner");
		const params = { companyId: company.id };
		const before = await prisma.user.count();
		for (const body of [{ email: "dona" }, { email: email(), password: "12345" }, {}])
			expect((await superAdmin.call(add, { body, params })).status).toBe(422);
		for (const { email: used } of [strange, customer.user])
			expect(await superAdmin.call(add, { body: { email: used }, params })).toMatchObject({
				body: { error: "EMAIL_TAKEN" },
				status: 409,
			});
		const body = { email: email() };
		expect(await superAdmin.call(add, { body, params: { companyId: "nenhuma" } })).toMatchObject(missing);
		expect(await statuses(add, { body, params }, owner)).toEqual([401, 403]);
		expect(await prisma.user.count()).toBe(before);
		expect(await prisma.user.findUnique({ where: { id: strange.id } })).toMatchObject({
			companyId: foreign.id,
		});
		expect(sent(company)).toEqual([]);
	});
});

describe("PATCH /companies/{companyId}/withdrawal-settings", () => {
	const edit = "PATCH /companies/{companyId}/withdrawal-settings";
	/** A company whose owner already opened the wallet. */
	async function ready() {
		const company = await create.company({ cnpj: null });
		await superAdmin.call("POST /companies/{companyId}/owner", {
			body: { email: email(), password: "senha-da-dona" },
			params: { companyId: company.id },
		});
		panel.api.backend.simpay.requests.length = 0;
		return company;
	}

	test("saves the document, sends it to SimIntPay and changes only that company", async () => {
		const company = await ready();
		const other = await stored(panel.foreign.id);
		const body = { cnpj: cnpj(), cnpjSource: "COMPANY", minimumCents: 5000, pixKey: " chave " };
		const params = { companyId: company.id };
		const saved = { cnpj: body.cnpj, cnpjSource: "COMPANY", simpayMerchantId: `merchant-${company.id}` };
		expect(await superAdmin.call(edit, { body, params })).toMatchObject({
			body: { ...saved, minimumCents: 5000, pixKey: "chave" },
			status: 200,
		});
		expect(await stored(company.id)).toMatchObject({
			...saved,
			withdrawalMinimumCents: 5000,
			withdrawalPixKey: "chave",
		});
		expect(sent(company)).toEqual([
			{
				body: { cnpj: body.cnpj, legalName: company.name },
				method: "PUT",
				path: `/platforms/tag-${company.id}/merchants/${company.id}`,
			},
		]);
		expect(await stored(panel.foreign.id)).toEqual(other);
	});

	test("the document is optional only when each unit carries its own", async () => {
		const company = await ready();
		const params = { companyId: company.id };
		const before = await stored(company.id);
		expect(
			await superAdmin.call(edit, { body: { cnpjSource: "COMPANY", minimumCents: null }, params }),
		).toMatchObject({ body: { error: "WITHDRAWAL_INVALID_CNPJ" }, status: 400 });
		expect(await stored(company.id)).toEqual(before);
		expect(
			await superAdmin.call(edit, { body: { cnpjSource: "UNIT", minimumCents: null }, params }),
		).toMatchObject({ body: { cnpj: null, cnpjSource: "UNIT", minimumCents: null }, status: 200 });
	});

	test("an invalid or taken document, a refusal of SimIntPay or of the person changes nothing", async () => {
		const { foreign, owner, statuses } = panel;
		const company = await ready();
		const before = await stored(company.id);
		const params = { companyId: company.id };
		const valid = { cnpj: cnpj(), cnpjSource: "COMPANY", minimumCents: 100 };
		const change = (data: object) => superAdmin.call(edit, { body: { ...valid, ...data }, params });
		for (const wrong of [{ cnpj: "123" }, { cnpjSource: "OTHER" }, { minimumCents: 0 }])
			expect((await change(wrong)).status).toBe(422);
		expect(await change({ cnpj: "11111111111111" })).toMatchObject({
			body: { error: "WITHDRAWAL_INVALID_CNPJ" },
			status: 400,
		});
		expect(await change({ cnpj: foreign.cnpj })).toMatchObject({
			body: { error: "WITHDRAWAL_CNPJ_TAKEN" },
			status: 409,
		});
		expect(await superAdmin.call(edit, { body: valid, params: { companyId: "nenhuma" } })).toMatchObject(
			missing,
		);
		expect(await statuses(edit, { body: valid, params }, owner)).toEqual([401, 403]);
		expect(sent(company)).toEqual([]);
		panel.api.backend.simpay.reply = () => undefined;
		expect(await change({})).toMatchObject(offline);
		expect(await stored(company.id)).toEqual(before);
	});
});

describe("DELETE /companies/{companyId}", () => {
	const remove = "DELETE /companies/{companyId}";

	test("removes the company with its units, and no other", async () => {
		const company = await create.company();
		const unit = await create.unit(company);
		expect(await superAdmin.call(remove, { params: { companyId: company.id } })).toMatchObject({
			body: { ok: true },
			status: 200,
		});
		expect(await stored(company.id)).toBeNull();
		expect(await prisma.unit.count({ where: { id: unit.id } })).toBe(0);
		expect(await stored(panel.foreign.id)).not.toBeNull();
		expect(await prisma.unit.count({ where: { id: panel.foreignUnit.id } })).toBe(1);
	});

	test("a company with coupons is refused and keeps its history", async () => {
		const company = await create.company();
		const coupon = await create.coupon(company);
		expect(await superAdmin.call(remove, { params: { companyId: company.id } })).toMatchObject({
			body: { error: "COMPANY_HAS_HISTORY" },
			status: 409,
		});
		expect(await stored(company.id)).not.toBeNull();
		expect(await prisma.coupon.count({ where: { id: coupon.id } })).toBe(1);
	});

	test("an unknown company or a refused person removes nothing", async () => {
		const { foreign, manager, owner, statuses } = panel;
		const before = await prisma.company.count();
		expect(await superAdmin.call(remove, { params: { companyId: "nenhuma" } })).toMatchObject(missing);
		expect(await statuses(remove, { params: { companyId: foreign.id } }, owner, manager)).toEqual([
			401, 403, 403,
		]);
		expect(await prisma.company.count()).toBe(before);
	});
});

describe("Meta token of a company", () => {
	test("is never answered, not even encrypted", async () => {
		const { id: companyId } = await create.company({ metaCapiToken: "encrypted-token" });
		const { body: companies } = await superAdmin.call("GET /companies");
		const { body: edited } = await superAdmin.call("PATCH /companies/{companyId}", {
			body: { name: "Com Pixel" },
			params: { companyId },
		});
		expect(JSON.stringify([companies, edited])).not.toContain("encrypted-token");
		expect(await stored(companyId)).toMatchObject({ metaCapiToken: "encrypted-token" });
	});
});
