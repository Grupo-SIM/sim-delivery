import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Caller } from "../support/api";
import * as create from "../support/factories";
import { cnpj, palette, prisma } from "../support/factories";
import { type Panel, startPanel } from "../support/panel";
import { type SimIntPay, useSimIntPay } from "../support/simintpay";

let panel: Panel;
let simintpay: SimIntPay;
/** Owner of the other company, signed in here. */
let stranger: Caller;
beforeAll(async () => {
	panel = await startPanel();
	simintpay = useSimIntPay(panel.api);
	stranger = await panel.api.signIn((await create.staff(panel.foreign, "owner")).email);
}, 90_000);
afterAll(() => panel?.stop());

const show = "GET /branding";
const stored = ({ id }: { id: string }) => prisma.company.findUniqueOrThrow({ where: { id } });

describe("GET /branding", () => {
	test("anyone sees the brand of the deployed company, or of the one asked for", async () => {
		const { company, foreign, visitor } = panel;
		expect(await visitor.call(show)).toMatchObject({
			body: { companyName: company.name, companySlug: company.slug, themeColors: company.themeColors },
			status: 200,
		});
		expect((await visitor.call(show, { query: { slug: foreign.slug } })).body).toMatchObject({
			cnpj: foreign.cnpj,
			companyName: foreign.name,
			companySlug: foreign.slug,
		});
	});

	test("an unknown company shows no brand at all, and an empty name is refused", async () => {
		const { visitor } = panel;
		expect((await visitor.call(show, { query: { slug: "nenhuma" } })).body).toMatchObject({
			cnpj: null,
			companyName: null,
			companySlug: null,
			themeColors: null,
		});
		expect((await visitor.call(show, { query: { slug: "" } })).status).toBe(422);
	});
});

describe("PUT /branding", () => {
	const edit = "PUT /branding";

	test("what the owner saves is what the store shows, and the rest stays", async () => {
		const { company, foreign, owner, visitor } = panel;
		const before = [await stored(company), await stored(foreign)] as const;
		const body = {
			address: "Rua Nova, 10",
			allowThemeToggle: false,
			defaultTheme: "dark",
			fontDisplay: "Lobster",
			fontDisplayScale: 120,
			footerPaymentMethods: ["PIX", "Crédito"],
			ga4Id: "G-123",
			loyaltyEnabled: true,
			orderStatusEmailTemplates: { pronto: { title: "Pode vir" } },
			orderStatusWhatsAppTemplates: { pronto: { message: "Está pronto" } },
			privacyContactEmail: "privacidade@example.test",
			themeColors: { dark: palette("#0f766e"), light: palette("#0f766e") },
			welcomeTitle: "Boas-vindas",
		};
		expect(await owner.call(edit, { body })).toMatchObject({ body, status: 200 });
		expect((await visitor.call(show)).body).toMatchObject({ ...body, companyName: company.name });
		const saved = await stored(company);
		expect(saved).toEqual({ ...before[0], ...body, updatedAt: saved.updatedAt });
		expect(await stored(foreign)).toEqual(before[1]);
	});

	test("the logo, icon, social links and support email can be cleared", async () => {
		const { company, owner } = panel;
		const filled = {
			footerFacebookUrl: "https://facebook.com/loja",
			footerInstagramUrl: "https://instagram.com/loja",
			footerSupportEmail: "ajuda@loja.test",
			logoUrl: "https://cdn.test/logo.png",
			mobileIconUrl: "https://cdn.test/icon.png",
		};
		expect(await owner.call(edit, { body: filled })).toMatchObject({ body: filled, status: 200 });
		const cleared = Object.fromEntries(Object.keys(filled).map(key => [key, null]));
		const blank = Object.fromEntries(Object.keys(filled).map(key => [key, ""]));
		expect(await owner.call(edit, { body: blank })).toMatchObject({ body: cleared, status: 200 });
		expect(await stored(company)).toMatchObject(cleared);
		expect((await panel.visitor.call(show)).body).toMatchObject({
			companyName: company.name,
			...cleared,
		});
	});

	test("the document and the legal name are kept equal at SimIntPay", async () => {
		const { company, owner } = panel;
		const { requests } = panel.api.backend.simpay;
		const sent = () =>
			requests.filter(({ method, path }) => method === "PUT" && path.endsWith(`/merchants/${company.id}`));
		const before = sent().length;
		const body = { cnpj: cnpj(), legalName: "Empresa Nova LTDA" };
		expect(await owner.call(edit, { body })).toMatchObject({ body, status: 200 });
		expect(await stored(company)).toMatchObject(body);
		expect(sent()).toHaveLength(before + 1);
		expect(sent().at(-1)!.body).toEqual(body);

		simintpay.offline = true;
		const refused = await owner.call(edit, { body: { legalName: "Outro nome" } });
		simintpay.offline = false;
		expect(refused).toMatchObject({ body: { error: "WITHDRAWAL_PROVIDER_ERROR" }, status: 502 });
		expect(await stored(company)).toMatchObject(body);
	});

	test("invalid data or the document of another company saves nothing", async () => {
		const { company, foreign, owner } = panel;
		const before = await stored(company);
		for (const wrong of [
			{ defaultTheme: "blue" },
			{ fontDisplayScale: 20 },
			{ logoUrl: "logo.png" },
			{ themeColors: { light: { primary: "#000000" } } },
			{ orderStatusEmailTemplates: { pronto: { title: "x".repeat(201) } } },
			{ footerPaymentMethods: Array(11).fill("PIX") },
		])
			expect((await owner.call(edit, { body: { ...wrong, welcomeTitle: "Não" } })).status).toBe(422);
		expect(await owner.call(edit, { body: { cnpj: "123", welcomeTitle: "Não" } })).toMatchObject({
			body: { error: "WITHDRAWAL_INVALID_CNPJ" },
			status: 400,
		});
		expect(await owner.call(edit, { body: { cnpj: foreign.cnpj, welcomeTitle: "Não" } })).toMatchObject({
			body: { error: "WITHDRAWAL_CNPJ_TAKEN" },
			status: 409,
		});
		expect(await stored(company)).toEqual(before);
	});

	test("whoever does not administer the brand changes nothing", async () => {
		const { api, attendant, company, customer, foreign, manager, statuses, unit } = panel;
		const before = [await stored(company), await stored(foreign)];
		const unitOwner = await api.as("unitOwner", { units: [unit] });
		const body = { welcomeTitle: "Tomada" };
		expect(await statuses(edit, { body }, manager, unitOwner, attendant, customer, stranger)).toEqual([
			401, 403, 403, 403, 403, 403,
		]);
		expect([await stored(company), await stored(foreign)]).toEqual(before);
	});
});

describe("GET /branding/tracking-settings", () => {
	const settings = "GET /branding/tracking-settings";

	test("tells whether there is a Meta token, which is stored encrypted and never answered", async () => {
		const { company, owner, visitor } = panel;
		const configured = async () => {
			const { body, response } = await owner.call(settings);
			return [body, response.headers.get("cache-control")];
		};
		expect(await configured()).toEqual([{ hasMetaCapiToken: false }, "no-store"]);
		const saved = await owner.call("PUT /branding", {
			body: { metaCapiToken: "segredo-da-meta", metaPixelId: "123" },
		});
		expect(saved).toMatchObject({ body: { metaPixelId: "123" }, status: 200 });
		const { metaCapiToken } = await stored(company);
		expect(metaCapiToken).toBeTruthy();
		const shown = JSON.stringify([metaCapiToken, saved.body, (await visitor.call(show)).body]);
		expect(shown).not.toContain("segredo-da-meta");
		expect(JSON.stringify(saved.body)).not.toContain(metaCapiToken!);
		expect(await configured()).toEqual([{ hasMetaCapiToken: true }, "no-store"]);
		await owner.call("PUT /branding", { body: { metaCapiToken: "" } });
		expect(await configured()).toEqual([{ hasMetaCapiToken: false }, "no-store"]);
		expect(await stored(company)).toMatchObject({ metaCapiToken: null, metaPixelId: "123" });
	});

	test("nobody outside the panel of the company sees it", async () => {
		const { customer, statuses } = panel;
		expect(await statuses(settings, {}, customer, stranger)).toEqual([401, 403, 403]);
	});

	test("only owner and superAdmin reach and change the company tracking; the unit's stays with its manager", async () => {
		const { api, attendant, company, manager, owner, unit } = panel;
		const unitOwner = await api.as("unitOwner", { units: [unit] });
		const before = await stored(company);
		for (const caller of [unitOwner, manager, attendant])
			expect((await caller.call(settings)).status).toBe(403);
		for (const caller of [unitOwner, manager])
			expect(
				(await caller.call("PUT /branding", { body: { metaCapiToken: "token", metaPixelId: "999" } })).status,
			).toBe(403);
		expect(await stored(company)).toEqual(before);
		expect(
			(
				await manager.call("PATCH /units/{unitId}", {
					body: { metaCapiToken: "unit-token", metaPixelId: "456" },
					params: { unitId: unit.id },
				})
			).status,
		).toBe(200);
		expect(await prisma.unit.findUniqueOrThrow({ where: { id: unit.id } })).toMatchObject({
			metaPixelId: "456",
		});
		expect((await owner.call(settings)).body).toEqual({ hasMetaCapiToken: false });
	});
});

describe("WhatsApp of the company", () => {
	const read = "GET /branding/whatsapp";
	const connect = "POST /branding/whatsapp/session";
	const qr = "GET /branding/whatsapp/qr";
	const disconnect = "POST /branding/whatsapp/disconnect";
	const connection = ({ id: companyId }: { id: string }) =>
		prisma.companyWhatsAppConnection.findUnique({ where: { companyId } });
	const connected = ({ id: companyId }: { id: string }) =>
		prisma.companyWhatsAppConnection.create({
			data: {
				companyId,
				connectedPhone: "+5581911111111",
				lastStatus: "WORKING",
				sessionName: `session-${companyId}`,
			},
		});

	/** Session of the company at WAHA, which is up. */
	let session: { me?: { id: string }; name: string; status: string } | undefined;
	beforeEach(async () => {
		session = undefined;
		await prisma.companyWhatsAppConnection.deleteMany();
		panel.api.backend.waha.requests.length = 0;
		panel.api.backend.waha.reply = ({ body, method, path }) => {
			if (path.endsWith("/auth/qr")) return new Response("qr", { headers: { "content-type": "image/png" } });
			if (method === "POST" && path === "/api/sessions")
				session = { name: String(body!.name), status: "SCAN_QR_CODE" };
			if (!session) return new Response(null, { status: 404 });
			if (path.endsWith("/logout")) session = { name: session.name, status: "STOPPED" };
			return session;
		};
	});

	test("QR and disconnect without a connection answer their own code", async () => {
		const { owner } = panel;
		expect(await owner.call(qr)).toMatchObject({
			body: { error: "WHATSAPP_NOT_CONFIGURED" },
			status: 404,
		});
		expect(await owner.call(disconnect)).toMatchObject({
			body: { error: "WHATSAPP_NOT_CONFIGURED" },
			status: 404,
		});
	});

	test("the owner connects the phone by QR code, follows its state and disconnects it", async () => {
		const { company, owner, visitor } = panel;
		const offered = async () => (await visitor.call(show)).body.whatsAppEnabled;
		const sessionName = `sim-delivery_${company.slug}`;
		expect(await owner.call(read)).toMatchObject({ body: { configured: false, status: null }, status: 200 });
		expect(await owner.call(connect)).toMatchObject({
			body: { configured: true, connectedPhone: null, sessionName, status: "SCAN_QR_CODE" },
			status: 200,
		});
		expect(await connection(company)).toMatchObject({ connectedPhone: null, sessionName });
		expect(await offered()).toBe(false);
		const image = await owner.call(qr);
		expect(image).toMatchObject({
			body: { dataUrl: `data:image/png;base64,${Buffer.from("qr").toString("base64")}` },
			status: 200,
		});
		expect(image.response.headers.get("cache-control")).toBe("no-store");
		Object.assign(session!, { me: { id: "5581999999999@c.us" }, status: "WORKING" });
		expect((await owner.call(read)).body).toMatchObject({
			connectedPhone: "+5581999999999",
			status: "WORKING",
		});
		expect(await offered()).toBe(true);
		expect(await owner.call(disconnect)).toMatchObject({
			body: { connectedPhone: null, status: "STOPPED" },
			status: 200,
		});
		expect(await connection(company)).toMatchObject({ connectedPhone: null, lastStatus: "STOPPED" });
		expect(await offered()).toBe(false);
	});

	test("while WAHA is down the panel keeps the last state, and connecting reports it", async () => {
		const { company, owner } = panel;
		await connected(company);
		panel.api.backend.waha.reply = () => undefined;
		const { body, status } = await owner.call(read);
		expect({ body, status }).toMatchObject({ body: { configured: true, status: "WORKING" }, status: 200 });
		expect(body.lastError).toBeTruthy();
		expect(await owner.call(connect)).toMatchObject({
			body: { error: "WHATSAPP_UNAVAILABLE" },
			status: 502,
		});
		expect(await owner.call(qr)).toMatchObject({ body: { error: "WHATSAPP_UNAVAILABLE" }, status: 502 });
		expect(await owner.call(disconnect)).toMatchObject({
			body: { error: "WHATSAPP_UNAVAILABLE" },
			status: 502,
		});
		expect(await connection(company)).toMatchObject({ connectedPhone: "+5581911111111" });
	});

	test("nobody outside the panel of the company reaches it, and only its owner changes it", async () => {
		const { api, attendant, company, courier, customer, foreign, manager, statuses, unit } = panel;
		const before = [await connected(company), await connected(foreign)];
		const unitOwner = await api.as("unitOwner", { units: [unit] });
		for (const name of [read, qr])
			expect(await statuses(name, {}, customer, stranger)).toEqual([401, 403, 403]);
		for (const caller of [unitOwner, manager, attendant, courier])
			expect((await caller.call(qr)).status).toBe(403);
		for (const name of [connect, disconnect])
			expect(await statuses(name, {}, unitOwner, manager, attendant, courier, customer, stranger)).toEqual([
				401, 403, 403, 403, 403, 403, 403,
			]);
		expect(panel.api.backend.waha.requests).toEqual([]);
		expect([await connection(company), await connection(foreign)]).toEqual(before);
	});
});
