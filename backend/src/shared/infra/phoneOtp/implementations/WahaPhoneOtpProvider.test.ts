import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { WahaClient } from "@/shared/infra/whatsapp";
import { WahaPhoneOtpProvider } from "./WahaPhoneOtpProvider";

const message = "Seu código de acesso é 123456. Ele expira em 30 minutos. Não compartilhe este código.";
const on = (sessionName: string) => ({ connectedPhone: "+5581999999999", sessionName });

function setup({
	company = { id: "company-1", whatsAppConnection: on("company-session") } as unknown,
	lastOrder = null as unknown,
	unit = null as unknown,
} = {}) {
	const sendText = mock(() => Promise.resolve());
	const database = {
		company: { findFirst: mock(async () => company) },
		order: { findFirst: mock(async () => lastOrder) },
		unit: { findFirst: mock(async () => unit) },
	};
	const provider = new WahaPhoneOtpProvider(
		{ sendText } as unknown as WahaClient,
		database as unknown as Pick<PrismaInstance, "company" | "order" | "unit">,
	);
	return { database, provider, sendText };
}

describe("WahaPhoneOtpProvider", () => {
	const originalSession = process.env.WAHA_SESSION;

	beforeEach(() => {
		process.env.COMPANY_SLUG = "acme";
		delete process.env.WAHA_SESSION;
	});
	afterEach(() => {
		if (originalSession === undefined) delete process.env.WAHA_SESSION;
		else process.env.WAHA_SESSION = originalSession;
	});

	it("uses the unit the visitor already accessed", async () => {
		const { provider, sendText } = setup({
			lastOrder: { unit: { whatsAppConnection: on("ordered-unit") } },
			unit: { whatsAppConnection: on("accessed-unit") },
		});

		await provider.sendCode("5581999999999", "123456", { unitSlug: "centro" });

		expect(sendText).toHaveBeenCalledWith("5581999999999", message, "accessed-unit");
	});

	it("falls back to the unit of the last order when no unit was accessed", async () => {
		const { database, provider, sendText } = setup({
			lastOrder: { unit: { whatsAppConnection: on("ordered-unit") } },
		});

		await provider.sendCode("5581999999999", "123456");

		expect(database.unit.findFirst).not.toHaveBeenCalled();
		expect(sendText).toHaveBeenCalledWith("5581999999999", message, "ordered-unit");
	});

	it("uses the company WhatsApp for a new customer", async () => {
		const { provider, sendText } = setup();

		await provider.sendCode("5581999999999", "123456");

		expect(sendText).toHaveBeenCalledWith("5581999999999", message, "company-session");
	});

	it("skips units whose WhatsApp is not connected", async () => {
		const { provider, sendText } = setup({
			lastOrder: { unit: { whatsAppConnection: { connectedPhone: null, sessionName: "ordered-unit" } } },
			unit: { whatsAppConnection: null },
		});

		await provider.sendCode("5581999999999", "123456", { unitSlug: "centro" });

		expect(sendText).toHaveBeenCalledWith("5581999999999", message, "company-session");
	});

	it("uses a connected unit when the company has no WhatsApp and no unit was accessed", async () => {
		const { provider, sendText } = setup({
			company: { id: "company-1", whatsAppConnection: null },
			unit: { whatsAppConnection: on("connected-unit") },
		});

		await provider.sendCode("5581999999999", "123456");

		expect(sendText).toHaveBeenCalledWith("5581999999999", message, "connected-unit");
	});

	it("uses the default WAHA session only when explicitly configured", async () => {
		process.env.WAHA_SESSION = "shared";
		const { provider, sendText } = setup({ company: { id: "company-1", whatsAppConnection: null } });

		await provider.sendCode("5581999999999", "123456");

		expect(sendText).toHaveBeenCalledWith("5581999999999", message, undefined);
	});

	it.each([
		null,
		{ id: "company-1", whatsAppConnection: null },
		{ id: "company-1", whatsAppConnection: { connectedPhone: null, sessionName: "company-session" } },
	])("rejects unconfigured phone login before sending an OTP (%j)", async company => {
		const { provider, sendText } = setup({ company });

		await expect(provider.sendCode("5581999999999", "123456")).rejects.toMatchObject({
			body: {
				code: "PHONE_LOGIN_NOT_ENABLED",
				message: "Login por celular não foi habilitado nesta empresa. Entre por e-mail.",
			},
			status: "FORBIDDEN",
		});
		expect(sendText).not.toHaveBeenCalled();
	});
});
