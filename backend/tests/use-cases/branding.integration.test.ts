import { afterEach, describe, expect, test } from "bun:test";
import { CompanyWhatsApp, GetBranding, UpdateBranding } from "../../src/modules/branding/useCases";
import { decryptSimpaySecret } from "../../src/shared/infra/simpay-secrets";
import { type WahaClient, WahaRequestError, type WahaSessionInfo } from "../../src/shared/infra/whatsapp";
import * as create from "../support/factories";
import { cnpj, palette, prisma } from "../support/factories";

const reload = (id: string) => prisma.company.findUniqueOrThrow({ where: { id } });

describe("branding", () => {
	const slug = process.env.COMPANY_SLUG;
	afterEach(() => {
		process.env.COMPANY_SLUG = slug;
	});

	const full = {
		address: "Rua Um, 10",
		allowThemeToggle: false,
		defaultTheme: "dark" as const,
		fontDisplay: "Poppins",
		fontDisplayScale: 110,
		fontDisplayUrl: "https://cdn.test/display.woff2",
		fontDisplayWeight: 700,
		fontFamily: "Inter",
		fontFamilyScale: 95,
		fontFamilyUrl: "https://cdn.test/text.woff2",
		fontFamilyWeight: 400,
		footerFacebookUrl: "https://facebook.com/loja",
		footerInstagramUrl: "https://instagram.com/loja",
		footerPaymentMethods: ["Pix"],
		footerSupportEmail: "ajuda@loja.test",
		footerText: "Rodapé",
		footerWhatsApp: "5581999999999",
		ga4Id: "G-1",
		gtmId: "GTM-1",
		legalName: "Loja Ltda",
		logoUrl: "https://cdn.test/logo.png",
		loyaltyEnabled: true,
		metaPixelId: "123",
		mobileIconUrl: "https://cdn.test/icon.png",
		orderStatusEmailTemplates: { entregue: { subject: "Chegou" } },
		orderStatusWhatsAppTemplates: { entregue: { message: "Chegou" } },
		privacyContactEmail: "dpo@loja.test",
		privacyContactPhone: "5581988888888",
		themeColors: { dark: palette("#111111"), light: palette("#222222") },
		unitFallbackImageUrl: "https://cdn.test/unit.png",
		welcomeDescription: "Direto em casa",
		welcomeEyebrow: "Peça online",
		welcomeTitle: "Bateu",
		welcomeTitleAccent: "Vontade?",
	};
	type Input = Parameters<UpdateBranding["execute"]>[0];

	test("what the owner saves is what the store of that company shows, and only it", async () => {
		const [company, other] = [await create.company(), await create.company()];
		const document = cnpj();
		const saved = await new UpdateBranding(prisma).execute({
			...full,
			cnpj: ` ${document} `,
			companyId: company.id,
		} as Input);
		const shown = await new GetBranding(prisma).execute({ slug: company.slug });
		expect(shown).toMatchObject({ ...full, cnpj: document, companyName: company.name } as object);
		expect(saved).toEqual(shown);
		expect(await reload(other.id)).toEqual(other);
	});

	test("saving part of it keeps the rest; blank text clears", async () => {
		const company = await create.company();
		const update = new UpdateBranding(prisma);
		await update.execute({ ...full, companyId: company.id } as Input);
		const before = await new GetBranding(prisma).execute({ slug: company.slug });
		expect(await update.execute({ companyId: company.id, footerText: "Novo" })).toEqual({
			...before,
			footerText: "Novo",
		});
		const blank = ["address", "cnpj", "ga4Id", "gtmId", "legalName", "metaPixelId"] as const;
		const contacts = ["privacyContactEmail", "privacyContactPhone"] as const;
		const keys = [...blank, ...contacts];
		const cleared = await update.execute({
			companyId: company.id,
			...Object.fromEntries(keys.map(key => [key, " "])),
		});
		expect(cleared).toMatchObject(Object.fromEntries(keys.map(key => [key, null])));
		const brandFields = [
			"footerFacebookUrl",
			"footerInstagramUrl",
			"footerSupportEmail",
			"logoUrl",
			"mobileIconUrl",
		] as const;
		const withoutBrand = await update.execute({
			companyId: company.id,
			...Object.fromEntries(brandFields.map(key => [key, null])),
		});
		expect(withoutBrand).toMatchObject(Object.fromEntries(brandFields.map(key => [key, null])));
	});

	test("an untouched company shows neutral defaults", async () => {
		const company = await create.company({ themeColors: undefined });
		const shown = await new GetBranding(prisma).execute({ slug: company.slug });
		expect(await new UpdateBranding(prisma).execute({ companyId: company.id })).toEqual(shown);
		expect(shown).toMatchObject({
			allowThemeToggle: true,
			defaultTheme: "light",
			footerPaymentMethods: [],
			loyaltyEnabled: false,
			themeColors: null,
			whatsAppEnabled: false,
		});
		expect(await new GetBranding(prisma).execute({ slug: "unknown" })).toEqual({
			...shown,
			cnpj: null,
			companyName: null,
			companySlug: null,
		});
	});

	test("without a slug in the request the deployed company answers", async () => {
		const company = await create.company();
		process.env.COMPANY_SLUG = company.slug;
		expect(await new GetBranding(prisma).execute({})).toMatchObject({ companyName: company.name });
	});

	test("the Meta token is stored encrypted, never returned, and can be removed", async () => {
		const company = await create.company();
		const update = new UpdateBranding(prisma);
		const saved = await update.execute({ companyId: company.id, metaCapiToken: " segredo " });
		const { metaCapiToken } = await reload(company.id);
		expect(metaCapiToken).not.toContain("segredo");
		expect(decryptSimpaySecret(metaCapiToken!)).toBe("segredo");
		expect(JSON.stringify(saved)).not.toMatch(/token/i);
		await update.execute({ companyId: company.id, footerText: "x" });
		expect((await reload(company.id)).metaCapiToken).toBe(metaCapiToken);
		await update.execute({ companyId: company.id, metaCapiToken: " " });
		expect((await reload(company.id)).metaCapiToken).toBeNull();
	});
});

describe("company document at SimIntPay", () => {
	function provider(failure?: { reason: unknown }) {
		const sent: { cnpj: string; externalMerchantId: string; legalName: string }[] = [];
		const update = new UpdateBranding(prisma, {
			provisionMerchant: async ({ cnpj, externalMerchantId, legalName }) => {
				if (failure) throw failure.reason;
				sent.push({ cnpj, externalMerchantId, legalName });
				return { id: "merchant" } as never;
			},
		});
		return { sent, update };
	}

	test("a new document or legal name reaches the provider; repeating them does not", async () => {
		const company = await create.company();
		const { sent, update } = provider();
		const document = cnpj();
		const base = { externalMerchantId: company.id };
		await update.execute({ cnpj: document, companyId: company.id });
		await update.execute({ companyId: company.id, legalName: "Loja Ltda" });
		await update.execute({ cnpj: document, companyId: company.id, legalName: "Loja Ltda" });
		await update.execute({ companyId: company.id, legalName: " " });
		await update.execute({ companyId: company.id, footerText: "x" });
		expect(sent).toEqual([
			{ ...base, cnpj: document, legalName: company.name },
			{ ...base, cnpj: document, legalName: "Loja Ltda" },
			{ ...base, cnpj: document, legalName: company.name },
		]);
	});

	test("a company without a document has nothing to send", async () => {
		const company = await create.company();
		const { sent, update } = provider();
		await update.execute({ cnpj: "", companyId: company.id });
		await update.execute({ companyId: company.id, legalName: "Loja Ltda" });
		expect(sent).toEqual([]);
		expect(await reload(company.id)).toMatchObject({ cnpj: null, legalName: "Loja Ltda" });
	});

	test("when the provider refuses, or the document is invalid, nothing is saved", async () => {
		const company = await create.company();
		for (const [reason, description] of [
			[new Error("Documento em uso"), "Documento em uso"],
			["down", undefined],
		])
			await expect(
				provider({ reason }).update.execute({ cnpj: cnpj(), companyId: company.id, footerText: "x" }),
			).rejects.toMatchObject({ description, message: "WITHDRAWAL_PROVIDER_ERROR" });
		const { sent, update } = provider();
		await expect(update.execute({ cnpj: "11111111111111", companyId: company.id })).rejects.toThrow(
			"WITHDRAWAL_INVALID_CNPJ",
		);
		expect(sent).toEqual([]);
		expect(await reload(company.id)).toEqual(company);
	});

	test("the document of another company is refused before reaching the provider", async () => {
		const [company, other] = [await create.company(), await create.company()];
		const { sent, update } = provider();
		await expect(update.execute({ cnpj: other.cnpj!, companyId: company.id })).rejects.toThrow(
			"WITHDRAWAL_CNPJ_TAKEN",
		);
		expect(sent).toEqual([]);
		expect(await reload(company.id)).toEqual(company);
	});

	test("a company that no longer exists reaches neither the provider nor the database", async () => {
		const { sent, update } = provider();
		await expect(update.execute({ cnpj: cnpj(), companyId: "missing" })).rejects.toMatchObject({
			code: "P2025",
		});
		expect(sent).toEqual([]);
	});
});

describe("company WhatsApp", () => {
	/** WAHA answering with the given status, or failing with the given error. */
	function waha(answer: WahaSessionInfo["status"] | Error, phone?: string) {
		const calls: string[] = [];
		const session = (status: string) => ({
			me: phone ? { id: `${phone}@c.us` } : undefined,
			name: "",
			status,
		});
		const action = (name: string, status: string) => async () => {
			calls.push(name);
			return session(status);
		};
		const operationFails =
			answer instanceof Error && (!(answer instanceof WahaRequestError) || answer.status !== 404);
		const client = {
			createSession: action("create", "SCAN_QR_CODE"),
			getQrDataUrl: async (name: string) => {
				if (operationFails) throw answer;
				return `qr:${name}`;
			},
			getSession: async () => {
				if (answer instanceof Error) throw answer;
				return session(answer);
			},
			logoutSession: async () => {
				if (operationFails) throw answer;
				return action("logout", "STOPPED")();
			},
			restartSession: action("restart", "STARTING"),
			startSession: action("start", "STARTING"),
		} as unknown as WahaClient;
		return { calls, whatsApp: new CompanyWhatsApp(prisma, () => client) };
	}
	const connectionOf = (companyId: string) =>
		prisma.companyWhatsAppConnection.findUnique({ where: { companyId } });

	test("a company that never connected has no session", async () => {
		const company = await create.company();
		expect(await waha("WORKING").whatsApp.get(company.id)).toMatchObject({ configured: false, status: null });
		expect(await connectionOf(company.id)).toBeNull();
	});

	test("connecting creates the session of the company once and keeps it", async () => {
		const [company, other] = [await create.company(), await create.company()];
		const sessionName = `sim-delivery_${company.slug}`;
		const missing = waha(new WahaRequestError(404));
		expect(await missing.whatsApp.connect(company.id)).toMatchObject({
			configured: true,
			connectedPhone: null,
			lastConnectedAt: null,
			sessionName,
			status: "SCAN_QR_CODE",
		});
		expect(missing.calls).toEqual(["create"]);
		expect(await missing.whatsApp.qr(company.id)).toBe(`qr:${sessionName}`);
		expect(await waha("WORKING", "5581999999999").whatsApp.connect(company.id)).toMatchObject({
			connectedPhone: "+5581999999999",
			lastConnectedAt: expect.any(String),
			sessionName,
		});
		expect(await connectionOf(other.id)).toBeNull();
		await expect(missing.whatsApp.qr(other.id)).rejects.toThrow("WHATSAPP_NOT_CONFIGURED");
	});

	test("a stopped session is started and a failed one is restarted", async () => {
		for (const [status, call] of [
			["STOPPED", "start"],
			["FAILED", "restart"],
			["WORKING", undefined],
		] as const) {
			const company = await create.company();
			const { calls, whatsApp } = waha(status);
			await whatsApp.connect(company.id);
			expect(calls).toEqual(call ? [call] : []);
		}
	});

	test("when WAHA fails, connecting is refused and the reason stays recorded until it recovers", async () => {
		const company = await create.company();
		for (const failure of [new WahaRequestError(500), new Error("offline")]) {
			const broken = waha(failure).whatsApp;
			await expect(broken.connect(company.id)).rejects.toThrow("WHATSAPP_UNAVAILABLE");
			await expect(broken.qr(company.id)).rejects.toThrow("WHATSAPP_UNAVAILABLE");
			await expect(broken.disconnect(company.id)).rejects.toThrow("WHATSAPP_UNAVAILABLE");
			expect(await connectionOf(company.id)).toMatchObject({ lastError: expect.stringContaining("iniciar") });
		}
		expect(await waha(new Error("offline")).whatsApp.get(company.id)).toMatchObject({
			lastError: expect.stringContaining("consultar"),
			status: "FAILED",
		});
		expect(await waha("WORKING", "5581999999999").whatsApp.get(company.id)).toMatchObject({
			lastError: null,
			lastSyncedAt: expect.any(String),
			status: "WORKING",
		});
		expect(await waha(new Error("offline")).whatsApp.get(company.id)).toMatchObject({
			connectedPhone: "+5581999999999",
			status: "WORKING",
		});
	});

	test("by default the configured WAHA server answers", async () => {
		const company = await create.company();
		await waha("WORKING").whatsApp.connect(company.id);
		const requests: string[] = [];
		await using server = Bun.serve({
			fetch: request => {
				requests.push(new URL(request.url).pathname);
				return Response.json({ me: { id: "5581999999999@c.us" }, name: "", status: "WORKING" });
			},
			hostname: "127.0.0.1",
			port: 0,
		});
		process.env.WAHA_BASE_URL = server.url.origin;
		try {
			expect(await new CompanyWhatsApp(prisma).get(company.id)).toMatchObject({
				connectedPhone: "+5581999999999",
				status: "WORKING",
			});
		} finally {
			delete process.env.WAHA_BASE_URL;
		}
		expect(requests).toEqual([`/api/sessions/sim-delivery_${company.slug}`]);
	});

	test("disconnecting forgets the number, so the store stops offering WhatsApp", async () => {
		const company = await create.company();
		const branding = async () =>
			(await new GetBranding(prisma).execute({ slug: company.slug })).whatsAppEnabled;
		await waha("WORKING", "5581999999999").whatsApp.connect(company.id);
		expect(await branding()).toBe(true);
		const { calls, whatsApp } = waha("WORKING");
		expect(await whatsApp.disconnect(company.id)).toMatchObject({ connectedPhone: null, status: "STOPPED" });
		expect(calls).toEqual(["logout"]);
		expect(await branding()).toBe(false);
	});
});
