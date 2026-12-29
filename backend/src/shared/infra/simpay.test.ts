import { afterEach, expect, it, mock, spyOn } from "bun:test";
import { quoteChangedTotal } from "./paymentProviderError";
import { isApprovedSimpayStatus, isFailedSimpayStatus, SimpayClient } from "./simpay";
import { decryptSimpaySecret, encryptSimpaySecret } from "./simpay-secrets";
import type { PrismaInstance } from "./sql";

const previous = { ...process.env };
afterEach(() => {
	mock.restore();
	for (const key of [
		"SIMPAY_PROVISIONING_TOKEN",
		"SIMPAY_CREDENTIALS_ENCRYPTION_KEY",
		"BETTER_AUTH_SECRETS",
	]) {
		if (previous[key] === undefined) delete process.env[key];
		else process.env[key] = previous[key];
	}
});
const scope = { externalMerchantId: "company", integrationKey: "sim-delivery_shop" };
const ready = {
	credentials: { accessToken: "scoped-token", webhookSecret: "webhook-secret" },
	id: "platform",
	merchant: { id: "merchant" },
	platform: { id: "platform", tag: "SHOP" },
	status: "READY",
};
function fixture(active = true) {
	process.env.SIMPAY_CREDENTIALS_ENCRYPTION_KEY = "ab".repeat(32);
	process.env.SIMPAY_PROVISIONING_TOKEN = "provision-token";
	let saved: any = active
		? {
				encryptedAccessToken: encryptSimpaySecret("scoped-token"),
				platformId: "platform",
				platformTag: "SHOP",
				status: "READY",
			}
		: null;
	const db = {
		company: { findUnique: async () => ({ id: "company", name: "Shop", slug: "shop" }) },
		companySimpayIntegration: {
			findUnique: async () => saved,
			upsert: mock(async ({ create, update }: any) => {
				saved = saved ? { ...saved, ...update } : create;
				return saved;
			}),
		},
		payment: { findMany: mock(async () => [] as { simpayPaymentId: string }[]) },
	};
	return { client: new SimpayClient(db as unknown as PrismaInstance), db, saved: () => saved };
}
it("normalizes canonical and historical provider statuses", () => {
	expect(isApprovedSimpayStatus(" completed ")).toBe(true);
	expect(isApprovedSimpayStatus("PENDING")).toBe(false);
	expect(isFailedSimpayStatus("not_authorized")).toBe(true);
});
it("reserves pending platform before owner and persists only registration metadata", async () => {
	const { client, saved } = fixture(false);
	const fetch = spyOn(globalThis, "fetch").mockResolvedValue(
		Response.json({ id: "reservation", status: "PENDING_OWNER" }),
	);
	expect(await client.provisionPlatform(scope, "Shop")).toEqual({
		id: "reservation",
		status: "PENDING_OWNER",
	});
	expect(String(fetch.mock.calls[0][0])).toEndWith("/platform-registrations/company");
	expect(fetch.mock.calls[0][1]?.headers).toHaveProperty("x-provisioning-token", "provision-token");
	expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({ legalName: "Shop", slug: "shop" });
	expect(saved()).toMatchObject({ companyId: "company", status: "PENDING_OWNER" });
});
it("completes owner with encrypted per-company credentials and no stored password", async () => {
	const { client, saved } = fixture(false);
	const fetch = spyOn(globalThis, "fetch").mockResolvedValue(Response.json(ready));
	expect(
		await client.provisionOwner(scope, {
			cnpj: null,
			email: "owner@example.com",
			legalName: "Shop",
			password: "secret123",
		}),
	).toEqual({ id: "merchant" });
	expect(String(fetch.mock.calls[0][0])).toEndWith("/platform-registrations/company/owner");
	expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toMatchObject({ clientStatus: "APPROVED" });
	expect(decryptSimpaySecret(saved().encryptedAccessToken)).toBe("scoped-token");
	expect(JSON.stringify(saved())).not.toContain("scoped-token");
	expect(JSON.stringify(saved())).not.toContain("secret123");
});
it("rejects incomplete active registration responses", async () => {
	const { client, db } = fixture(false);
	spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ id: "platform", status: "READY" }));
	await expect(client.provisionPlatform(scope, "Shop")).rejects.toThrow("credenciais");
	expect(db.companySimpayIntegration.upsert).not.toHaveBeenCalled();
});
it("sends the base, breakdown, expected total and idempotency only through canonical merchant scope", async () => {
	const { client } = fixture();
	const fetch = spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(Response.json({ id: "merchant" }))
		.mockResolvedValueOnce(
			Response.json({
				amountCents: 10537,
				paymentId: "gateway",
				pixContent: "copy",
				qrCode: "qr",
				status: "PENDING",
				transactionId: "transaction",
			}),
		);
	const params = {
		charge: {
			amountCents: 10000,
			deliveryAmountCents: 1000,
			items: [{ key: "item", quantity: 1, unitPriceCents: 9000 }],
			itemsAmountCents: 9000,
		},
		description: "Pedido",
		document: "52998224725",
		document_type: "CPF",
		email: "buyer@example.com",
		expectedTotalCents: 10537,
		idempotencyKey: "attempt",
		name: "Maria Silva",
	};
	expect(
		await client.createPixPayment(params, { ...scope, cnpj: "10802530000107", legalName: "Shop" }),
	).toMatchObject({ paymentId: "gateway", pix_content: "copy", pix_qrcode: "qr" });
	expect(String(fetch.mock.calls[1][0])).toEndWith("/platforms/SHOP/merchants/company/payments");
	expect(fetch.mock.calls[1][1]?.headers).toHaveProperty("x-access-token", "scoped-token");
	expect(fetch.mock.calls[1][1]?.headers).not.toHaveProperty("x-internal-token");
	expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).toMatchObject({
		amountCents: 10000,
		customer: { documentType: "CPF" },
		deliveryAmountCents: 1000,
		expectedTotalCents: 10537,
		idempotencyKey: "attempt",
		items: params.charge.items,
		itemsAmountCents: 9000,
		paymentMethod: "PIX",
	});
	expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).not.toHaveProperty("allocation");
});
it("returns the shares frozen with a card charge, and zero when there are none", async () => {
	const { client } = fixture();
	const charged = { paymentId: "gateway", status: "COMPLETED", transactionId: "transaction" };
	spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(Response.json({ ...charged, coproductionCents: 700, simintpayFeeCents: 40 }))
		.mockResolvedValueOnce(Response.json(charged));
	const charge = () =>
		client.createCardPayment({ charge: {} } as never, { ...scope, cnpj: null, legalName: "Shop" });
	expect(await charge()).toMatchObject({ coproductionCents: 700, sellerFeeCents: 40 });
	expect(await charge()).toMatchObject({ coproductionCents: 0, sellerFeeCents: 0 });
});
it("quotes the base with the merchant token and card at one installment", async () => {
	const { client } = fixture();
	const quote = {
		additiveFeeCents: 500,
		additiveRevision: "rev",
		baseAmountCents: 10000,
		buyerInterestCents: 0,
		feeMode: "BOTH",
		netAmountCents: 9601,
		sellerFeeCents: 399,
		totalAmountCents: 10500,
	};
	const fetch = spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json(quote));
	expect(
		await client.quotePayment(scope, {
			amountCents: 10000,
			deliveryAmountCents: 1000,
			itemsAmountCents: 9000,
			paymentMethod: "CREDIT_CARD",
		}),
	).toEqual(quote as never);
	expect(String(fetch.mock.calls[0][0])).toEndWith("/platforms/SHOP/merchants/company/payments/quote");
	expect(fetch.mock.calls[0][1]?.headers).toHaveProperty("x-access-token", "scoped-token");
	expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({
		amountCents: 10000,
		deliveryAmountCents: 1000,
		installments: 1,
		itemsAmountCents: 9000,
		paymentMethod: "CREDIT_CARD",
	});
});
it("exposes the current total of a QUOTE_CHANGED refusal", async () => {
	const { client } = fixture();
	spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(Response.json({ id: "merchant" }))
		.mockResolvedValueOnce(
			Response.json(
				{ code: "QUOTE_CHANGED", expectedTotalCents: 10600, message: "Preço alterado" },
				{ status: 409 },
			),
		);
	const params = {
		charge: { amountCents: 10000, deliveryAmountCents: 0, itemsAmountCents: 10000 },
		description: "Pedido",
		document: "52998224725",
		document_type: "CPF",
		email: "buyer@example.com",
		expectedTotalCents: 10537,
		idempotencyKey: "attempt",
		name: "Maria Silva",
	};
	const error = await client
		.createPixPayment(params, { ...scope, cnpj: "10802530000107", legalName: "Shop" })
		.catch(caught => caught);
	expect(quoteChangedTotal(error)).toBe(10600);
	expect(quoteChangedTotal(new Error("other"))).toBeNull();
});
it("adapts canonical withdrawal amounts, pagination and decimal rates", async () => {
	const { client } = fixture();
	const row = {
		amountCents: 800,
		createdAt: "2026-10-22T00:00:00Z",
		feeCents: 200,
		grossAmountCents: 1000,
		id: "withdrawal",
		pixKey: "key",
		rejectionReason: null,
		requestId: "local",
		status: "PENDING",
		updatedAt: "2026-10-22T00:00:00Z",
	};
	const fetch = spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(Response.json(row))
		.mockResolvedValueOnce(
			Response.json({ data: [row], meta: { limit: 10, page: 1, total: 1, totalPages: 1 } }),
		)
		.mockResolvedValueOnce(
			Response.json({ availableBalanceCents: 5000, feePolicy: { fixedCents: 200, rate: 0.025 } }),
		);
	expect(
		await client.requestWithdrawal(scope, { grossAmountCents: 1000, pixKey: "key", requestId: "local" }),
	).toMatchObject({ netAmountCents: 800, requestId: "local" });
	expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({
		amountCents: 1000,
		idempotencyKey: "local",
		pixKey: "key",
	});
	expect(await client.listWithdrawals(scope, 1, 10)).toMatchObject({
		items: [{ netAmountCents: 800 }],
		meta: { pageSize: 10, totalItems: 1 },
	});
	expect((await client.getWithdrawalSummary(scope)).feePolicy).toEqual({
		fixedCents: 200,
		percentBasisPoints: 250,
	});
});
it("downloads a withdrawal receipt as binary through the merchant scope and keeps the provider 404", async () => {
	const { client } = fixture();
	const fetch = spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(
			new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "application/pdf" } }),
		)
		.mockResolvedValueOnce(Response.json({ message: "Comprovante não disponível" }, { status: 404 }));
	expect(await client.getWithdrawalReceipt(scope, "w/1")).toEqual({
		content: new Uint8Array([1, 2, 3]),
		contentType: "application/pdf",
	});
	expect(String(fetch.mock.calls[0][0])).toEndWith(
		"/platforms/SHOP/merchants/company/finance/withdrawals/w%2F1/receipt",
	);
	expect(fetch.mock.calls[0][1]?.headers).toHaveProperty("x-access-token", "scoped-token");
	await expect(client.getWithdrawalReceipt(scope, "w")).rejects.toMatchObject({
		message: "Comprovante não disponível",
		status: 404,
	});
});
it("refuses anonymous historical status and charges without company scope", async () => {
	const { client } = fixture();
	const fetch = spyOn(globalThis, "fetch");
	await expect(client.getPaymentStatus("historic")).rejects.toThrow("associação");
	await expect(client.createPixPayment({} as never)).rejects.toThrow("carteira");
	expect(fetch).not.toHaveBeenCalled();
});
it("preserves provider errors, including non-JSON errors", async () => {
	const { client } = fixture();
	spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(Response.json({ message: "Conflito" }, { status: 409 }))
		.mockResolvedValueOnce(new Response("Bad gateway", { status: 502 }));
	await expect(client.getPaymentStatus("payment", scope)).rejects.toThrow("Conflito");
	await expect(client.getPaymentStatus("payment", scope)).rejects.toThrow("HTTP 502");
});
it("detects wrong encryption key and preserves dedicated-key requirements for legacy ciphertext", () => {
	fixture();
	const encoded = encryptSimpaySecret("test-secret");
	expect(decryptSimpaySecret(encoded)).toBe("test-secret");
	process.env.SIMPAY_CREDENTIALS_ENCRYPTION_KEY = "cd".repeat(32);
	expect(() => decryptSimpaySecret(encoded)).toThrow();
	delete process.env.SIMPAY_CREDENTIALS_ENCRYPTION_KEY;
	expect(() => decryptSimpaySecret(encoded)).toThrow("SIMPAY_CREDENTIALS_ENCRYPTION_KEY");
});

it("blocks credential activation when pending historical payments cannot be proven", async () => {
	const { client, db } = fixture(false);
	db.payment.findMany.mockResolvedValue([{ simpayPaymentId: "historic-payment" }]);
	const fetch = spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(Response.json(ready))
		.mockResolvedValueOnce(Response.json({ compatible: false, conflicts: ["historic-payment"] }));
	await expect(client.provisionPlatform(scope, "Shop")).rejects.toThrow("Histórico financeiro");
	expect(db.companySimpayIntegration.upsert).not.toHaveBeenCalled();
	expect(String(fetch.mock.calls[1][0])).toEndWith("/platform-registrations/company/compatibility");
});

it("preserves canonical error codes when Nest returns a generic exception message", async () => {
	const { client } = fixture();
	spyOn(globalThis, "fetch").mockResolvedValue(
		Response.json(
			{
				code: "DELIVERY_PROFILE_NOT_CONFIGURED",
				error: "UnprocessableEntityException",
				message: "Unprocessable Entity Exception",
				statusCode: 422,
			},
			{ status: 422 },
		),
	);
	await expect(client.getPaymentAttempt(scope, "attempt")).rejects.toMatchObject({
		code: "DELIVERY_PROFILE_NOT_CONFIGURED",
		message: "Unprocessable Entity Exception (DELIVERY_PROFILE_NOT_CONFIGURED)",
		status: 422,
	});
});
it("preserves a code-only canonical rejection instead of hiding it behind HTTP status", async () => {
	const { client } = fixture();
	spyOn(globalThis, "fetch").mockResolvedValue(
		Response.json({ code: "INVALID_PAYMENT_CONTRACT" }, { status: 422 }),
	);
	await expect(client.getPaymentAttempt(scope, "attempt")).rejects.toMatchObject({
		code: "INVALID_PAYMENT_CONTRACT",
		message: "Erro na API canônica SIM INT PAY (HTTP 422) (INVALID_PAYMENT_CONTRACT)",
		status: 422,
	});
});

it("activates a company with existing auth secrets and no dedicated payment encryption variable", async () => {
	const { client, saved } = fixture(false);
	delete process.env.SIMPAY_CREDENTIALS_ENCRYPTION_KEY;
	process.env.BETTER_AUTH_SECRETS = "1:existing-auth-secret-with-more-than-32-characters";
	spyOn(globalThis, "fetch").mockResolvedValue(Response.json(ready));
	expect(await client.provisionPlatform(scope, "Shop")).toEqual({ id: "platform", status: "READY" });
	expect(saved().encryptedAccessToken).toStartWith("v2:1:");
	expect(decryptSimpaySecret(saved().encryptedAccessToken)).toBe("scoped-token");
	expect(decryptSimpaySecret(saved().encryptedWebhookSecret)).toBe("webhook-secret");
});
