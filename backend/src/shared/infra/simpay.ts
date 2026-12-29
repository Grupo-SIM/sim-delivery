/**
 * SIM INT PAY client. New charges use authenticated company-scoped merchant
 * endpoints: Delivery sends the merchant base and items, SimIntPay prices the
 * buyer total (quote first, then charge with `expectedTotalCents`). Historical references
 * require an explicit company binding; no anonymous provider fallback.
 */

import { extractPaymentProviderMessage, PaymentProviderError } from "./paymentProviderError";
import { decryptSimpaySecret, encryptSimpaySecret } from "./simpay-secrets";
import { type PrismaInstance, prisma } from "./sql";

export interface SimpayChargeItem {
	key: string;
	quantity: number;
	unitPriceCents: number;
}

/** Merchant base SimIntPay prices: items after discounts/credits plus freight. */
export interface SimpayChargeBase {
	/** Items after discounts + freight; what the merchant sells, before any SimIntPay fee. */
	amountCents: number;
	deliveryAmountCents: number;
	items?: SimpayChargeItem[];
	itemsAmountCents: number;
}

export interface SimpayPaymentQuoteInput extends SimpayChargeBase {
	paymentMethod: "CREDIT_CARD" | "PIX";
}

export interface SimpayPaymentQuote {
	additiveFeeCents: number;
	additiveRevision: string | null;
	baseAmountCents: number;
	buyerInterestCents: number;
	feeMode: "ADDITIVE_ONLY" | "BOTH" | "SIMINTPAY_ONLY";
	netAmountCents: number;
	sellerFeeCents: number;
	totalAmountCents: number;
}

export interface SimpayCardPaymentParams {
	idempotencyKey: string;
	charge: SimpayChargeBase;
	/** Buyer total from the quote; SimIntPay answers 409 QUOTE_CHANGED when it no longer matches. */
	expectedTotalCents: number;
	/** CPF/CNPJ (digits) the sale is issued under; SimIntPay stores it on the transaction. */
	merchantDocument?: string | null;
	document: string;
	document_type: string;
	email: string;
	name: string;
	mobile_phone?: string;
	description: string;
	holder_name: string;
	token: string;
	bin: string;
	brand: string;
	installments: number;
}

export interface SimpayPaymentResponse extends SimpayChargeAmounts {
	/** Shares frozen with the charge. A card may be approved right here, with no later status to read them from. */
	coproductionCents: number;
	sellerFeeCents: number;
	transactionId: string;
	paymentId: string;
	status: string;
	id?: string;
	message?: string;
	payment_info?: {
		installment_amount: number;
		total_amount: number;
		authorization_code?: string;
	};
}

export interface SimpayPixPaymentParams {
	idempotencyKey: string;
	charge: SimpayChargeBase;
	/** Buyer total from the quote; SimIntPay answers 409 QUOTE_CHANGED when it no longer matches. */
	expectedTotalCents: number;
	/** CPF/CNPJ (digits) the sale is issued under; SimIntPay stores it on the transaction. */
	merchantDocument?: string | null;
	document: string;
	document_type: string;
	email: string;
	name: string;
	mobile_phone?: string;
	description: string;
}

export interface SimpayPixCreateResponse extends SimpayChargeAmounts {
	pix_qrcode: string | null;
	pix_content: string | null;
	/** Fallback image URL for the QR code when `pix_qrcode` is absent. */
	pix_qrcode_url?: string | null;
	id?: string;
	paymentId?: string;
	transactionId?: string;
	/** Present when the gateway declined the charge (e.g. invalid document). */
	status?: string;
	status_details?: string;
	internal_msg?: string;
	message?: string;
}

export interface SimpayMerchantReference {
	/** Absent when the company has no document of its own (each unit carries one). */
	cnpj?: string | null;
	externalMerchantId: string;
	integrationKey: string;
	legalName: string;
}

export interface SimpayMerchantScope {
	externalMerchantId: string;
	integrationKey: string;
}

export interface SimpayFeeLane {
	channel: "ONLINE";
	fixedCents: number;
	installments: number;
	method: "BOLETO" | "CREDIT_CARD" | "DEBIT_CARD" | "PIX";
	ratePpm: number;
}

/** Sum of the active buyer fees of one scope: basis points and cents. */
export interface SimpayBuyerFeeScopeTotal {
	fixedValue: number;
	percentageValue: number;
}

/** Buyer fee surcharge totals per application scope; zeros mean none. SimIntPay stores sums only. */
export interface SimpayBuyerFeeTotals {
	order: SimpayBuyerFeeScopeTotal;
	product: SimpayBuyerFeeScopeTotal;
}

export interface SimpayBuyerFees {
	/** Actual generic rates charged by SimIntPay; provenance belongs to Delivery. */
	effective: SimpayBuyerFeeTotals;
	/** Changes on every buyer write, including same-value administrative writes. */
	revision: string;
}

export interface SimpayCompanyFees {
	/** Buyer fee totals SimIntPay stores for this company's platform. */
	additiveFees?: SimpayBuyerFees;
	/** Which fee sets SimIntPay applies to this company's payments. */
	mode: "ADDITIVE_ONLY" | "BOTH" | "SIMINTPAY_ONLY";
	/** Global acquirer cost per lane: what SimIntPay pays regardless of seller. */
	costs: SimpayFeeLane[];
	/** `METHOD/installments` lanes this platform does not accept; excluded from coverage. */
	disabledLanes: string[];
	lanes: SimpayFeeLane[];
	version: string;
}

export interface SimpayFeeDefaults {
	costs: SimpayFeeLane[];
	lanes: SimpayFeeLane[];
}

export function simpayIntegrationKey(companySlug: string): string {
	return `sim-delivery_${companySlug}`;
}

export interface SimpayWithdrawalDocument {
	includeUnattributed?: boolean;
	value: string;
}

export interface SimpayWithdrawalSummary {
	availableBalanceCents: number;
	blockReason: string | null;
	canRequest: boolean;
	feePolicy: { fixedCents: number; percentBasisPoints: number };
	processingCount: number;
	processingGrossCents: number;
}

export interface SimpayWithdrawal {
	createdAt: string;
	feeCents: number;
	grossAmountCents: number;
	id: string;
	netAmountCents: number;
	pixKey: string;
	/** A payment receipt is stored and visible; false when SimIntPay does not report it. */
	receiptAvailable: boolean;
	rejectionReason: string | null;
	requestId: string | null;
	status: string;
	updatedAt: string;
}

export interface SimpayReconciliationResult {
	attributed: number;
	conflicts: string[];
	creditedCents: number;
	dryRun: boolean;
	skipped: number;
}

const APPROVED_PAYMENT_STATUSES = new Set([
	"APPROVED",
	"AUTHORIZED",
	"CAPTURED",
	"CHARGE-APPROVED",
	"COMPLETED",
	"CONFIRMED",
	"PAID",
	"SUCCEEDED",
	"SUCCESS",
]);

const FAILED_PAYMENT_STATUSES = new Set([
	"CANCELED",
	"CANCELLED",
	"CHARGEBACK",
	"EXPIRED",
	"FAILED",
	"NOT_AUTHORIZED",
	"REFUNDED",
	"REJECTED",
]);

function normalizePaymentStatus(status: unknown): string {
	return typeof status === "string" ? status.trim().toUpperCase() : "";
}

export function isApprovedSimpayStatus(status: unknown): boolean {
	return APPROVED_PAYMENT_STATUSES.has(normalizePaymentStatus(status));
}

export function isFailedSimpayStatus(status: unknown): boolean {
	return FAILED_PAYMENT_STATUSES.has(normalizePaymentStatus(status));
}

interface CanonicalPayment {
	transactionId: string;
	paymentId: string | null;
	status: string;
	amountCents: number;
	totalAmountCents?: number;
	netAmountCents?: number;
	coproductionCents?: number;
	simintpayFeeCents?: number;
	qrCode?: string | null;
	pixContent?: string | null;
	pixExpire?: string | null;
}
interface RegistrationResult {
	id: string;
	status: "PENDING_OWNER" | "READY";
	platform?: { id: string; tag: string };
	merchant?: { id: string };
	credentials?: { accessToken: string; webhookSecret: string };
}
export interface CanonicalCardToken {
	token: string;
	bin: string;
	last4: string;
	brand: string;
	expiryMonth: string;
	expiryYear: string;
	holderName: string;
	customerId: string;
}
function baseUrl() {
	return (process.env.SIMPAY_API_URL?.trim() || "https://simpay-back.simintermediacoes.com").replace(
		/\/+$/,
		"",
	);
}

/** Settled amounts; absent on charges SimIntPay priced before the quote contract. */
export interface SimpayChargeAmounts {
	netAmountCents?: number;
	totalAmountCents?: number;
}

export interface SimpayPaymentStatus extends SimpayChargeAmounts {
	coproductionCents: number;
	paymentId: string;
	sellerFeeCents: number;
	status: string;
}

function amounts(result: SimpayChargeAmounts): SimpayChargeAmounts {
	return {
		...(typeof result.netAmountCents === "number" ? { netAmountCents: result.netAmountCents } : {}),
		...(typeof result.totalAmountCents === "number" ? { totalAmountCents: result.totalAmountCents } : {}),
	};
}

function chargeBody(base: SimpayChargeBase) {
	return {
		amountCents: base.amountCents,
		...(base.items?.length ? { items: base.items } : {}),
		deliveryAmountCents: base.deliveryAmountCents,
		itemsAmountCents: base.itemsAmountCents,
	};
}

export class SimpayClient {
	constructor(private readonly db: PrismaInstance) {}
	private async request(
		path: string,
		options: { accept?: string; token?: string; provisioning?: boolean; method?: string; body?: unknown },
	): Promise<Response> {
		const token = options.provisioning
			? process.env.SIMPAY_PROVISIONING_TOKEN || process.env.SIMPAY_INTERNAL_TOKEN
			: options.token;
		if (!token) throw new PaymentProviderError("Simpay", "Credencial SIM INT PAY não configurada.", 503);
		return fetch(`${baseUrl()}${path}`, {
			cache: "no-store",
			headers: {
				Accept: options.accept ?? "application/json",
				"Content-Type": "application/json",
				[options.provisioning ? "x-provisioning-token" : "x-access-token"]: token,
			},
			method: options.method ?? "GET",
			signal: AbortSignal.timeout(30000),
			...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
		});
	}
	private failure(status: number, data: unknown): PaymentProviderError {
		const code =
			data && typeof data === "object" && "code" in data && typeof data.code === "string"
				? data.code
				: undefined;
		const message =
			extractPaymentProviderMessage(data) || `Erro na API canônica SIM INT PAY (HTTP ${status})`;
		return new PaymentProviderError("Simpay", code ? `${message} (${code})` : message, status, code, data);
	}
	private async json<T>(
		path: string,
		options: { token?: string; provisioning?: boolean; method?: string; body?: unknown } = {},
	): Promise<T> {
		const response = await this.request(path, options);
		const data = await response.json().catch(() => null);
		if (!response.ok || !data) throw this.failure(response.status, data);
		return data as T;
	}
	private async save(companyId: string, result: RegistrationResult) {
		if (!result.id || !["PENDING_OWNER", "READY"].includes(result.status))
			throw new PaymentProviderError("Simpay", "Resposta de provisionamento inválida.", 502);
		if (
			result.status === "READY" &&
			(!result.platform?.id ||
				!result.platform.tag ||
				!result.merchant?.id ||
				!result.credentials?.accessToken ||
				!result.credentials.webhookSecret)
		)
			throw new PaymentProviderError("Simpay", "Resposta sem credenciais empresariais.", 502);
		if (result.status === "READY") {
			const pending = await this.db.payment.findMany({
				select: { simpayPaymentId: true },
				where: { order: { companyId }, simpayPaymentId: { not: null }, status: "pending" },
			});
			const references = [
				...new Set(pending.map(row => row.simpayPaymentId).filter((id): id is string => !!id)),
			];
			for (let offset = 0; offset < references.length; offset += 500) {
				const audit = await this.json<{ compatible: boolean; conflicts: string[] }>(
					`/platform-registrations/${encodeURIComponent(companyId)}/compatibility`,
					{
						body: { references: references.slice(offset, offset + 500) },
						method: "POST",
						provisioning: true,
					},
				);
				if (!audit.compatible || audit.conflicts.length)
					throw new PaymentProviderError(
						"Simpay",
						"Histórico financeiro pendente sem vínculo comprovado; revise associações antes de migrar esta empresa.",
						409,
					);
			}
		}
		const data = {
			registrationId: result.platform?.id ?? result.id,
			status: result.status,
			...(result.status === "READY"
				? {
						encryptedAccessToken: encryptSimpaySecret(result.credentials!.accessToken),
						encryptedWebhookSecret: encryptSimpaySecret(result.credentials!.webhookSecret),
						merchantId: result.merchant!.id,
						platformId: result.platform!.id,
						platformTag: result.platform!.tag,
					}
				: {}),
		};
		await this.db.companySimpayIntegration.upsert({
			create: { companyId, ...data },
			update: data,
			where: { companyId },
		});
	}
	async provisionPlatform(
		scope: SimpayMerchantScope,
		legalName: string,
	): Promise<{ id: string; status: "PENDING_OWNER" | "READY" }> {
		const result = await this.json<RegistrationResult>(
			`/platform-registrations/${encodeURIComponent(scope.externalMerchantId)}`,
			{
				body: { legalName, slug: scope.integrationKey.replace(/^sim-delivery_/, "") },
				method: "PUT",
				provisioning: true,
			},
		);
		await this.save(scope.externalMerchantId, result);
		return { id: result.id, status: result.status };
	}
	async provisionOwner(
		scope: SimpayMerchantScope,
		owner: { cnpj?: string | null; email: string; legalName: string; password?: string },
	): Promise<{ id: string }> {
		const result = await this.json<RegistrationResult>(
			`/platform-registrations/${encodeURIComponent(scope.externalMerchantId)}/owner`,
			{
				body: {
					...owner,
					clientStatus: "APPROVED",
					slug: scope.integrationKey.replace(/^sim-delivery_/, ""),
				},
				method: "PUT",
				provisioning: true,
			},
		);
		await this.save(scope.externalMerchantId, result);
		return { id: result.merchant!.id };
	}
	/** SimIntPay's own (subtractive) fees for one company, read with the provisioning credential. */
	async companyFees(companyId: string): Promise<SimpayCompanyFees> {
		return this.json(`/platform-registrations/${encodeURIComponent(companyId)}/fees`, { provisioning: true });
	}
	/** Global SimIntPay fees (no company override) and the highest acquirer cost per lane. Admin-only data. */
	async feeDefaults(): Promise<SimpayFeeDefaults> {
		return this.json("/platform-registrations/fees/defaults", { provisioning: true });
	}
	async saveCompanyFees(
		companyId: string,
		input: {
			additiveFees?: SimpayBuyerFeeTotals;
			additiveRevision?: string;
			disabledLanes?: string[];
			lanes: SimpayFeeLane[];
			mode?: SimpayCompanyFees["mode"];
			version: string;
		},
	): Promise<SimpayCompanyFees> {
		return this.json(`/platform-registrations/${encodeURIComponent(companyId)}/fees`, {
			body: input,
			method: "PUT",
			provisioning: true,
		});
	}
	private async access(scope: SimpayMerchantScope) {
		let integration = await this.db.companySimpayIntegration.findUnique({
			where: { companyId: scope.externalMerchantId },
		});
		if (integration?.status !== "READY") {
			const company = await this.db.company.findUnique({ where: { id: scope.externalMerchantId } });
			if (!company) throw new PaymentProviderError("Simpay", "Empresa não encontrada.", 404);
			await this.provisionPlatform(
				{ externalMerchantId: company.id, integrationKey: simpayIntegrationKey(company.slug) },
				company.name,
			);
			integration = await this.db.companySimpayIntegration.findUnique({ where: { companyId: company.id } });
		}
		if (!integration?.platformTag || !integration.encryptedAccessToken || integration.status !== "READY")
			throw new PaymentProviderError(
				"Simpay",
				"Cadastre o primeiro dono para concluir integração financeira.",
				422,
			);
		return {
			path: `/platforms/${encodeURIComponent(integration.platformTag)}/merchants/${encodeURIComponent(scope.externalMerchantId)}`,
			token: decryptSimpaySecret(integration.encryptedAccessToken),
		};
	}
	private async scoped<T>(
		scope: SimpayMerchantScope,
		path: string,
		body?: unknown,
		method?: string,
	): Promise<T> {
		const access = await this.access(scope);
		return this.json<T>(access.path + path, {
			body,
			method: method ?? (body === undefined ? "GET" : "POST"),
			token: access.token,
		});
	}
	async provisionMerchant(scope: SimpayMerchantReference & { cnpj: string }): Promise<{ id: string }> {
		return this.scoped(scope, "", { cnpj: scope.cnpj, legalName: scope.legalName }, "PUT");
	}
	async createCustomer(
		scope: SimpayMerchantScope,
		input: { externalCustomerId: string; name: string; email: string; document: string; phone?: string },
	): Promise<{ id: string }> {
		return this.scoped(scope, "/customers", input);
	}
	async tokenizeCard(
		scope: SimpayMerchantScope,
		customerId: string,
		input: {
			number: string;
			cvv: string;
			expMonth: number;
			expYear: number;
			holderName: string;
			holderDocument: string;
		},
	): Promise<CanonicalCardToken> {
		return this.scoped(scope, `/customers/${encodeURIComponent(customerId)}/card-tokens`, input);
	}
	private async createPayment(
		params: SimpayPixPaymentParams | SimpayCardPaymentParams,
		scope: SimpayMerchantReference | undefined,
		method: "PIX" | "CREDIT_CARD",
	) {
		if (!scope)
			throw new PaymentProviderError(
				"Simpay",
				"Configure o CPF/CNPJ e a carteira da empresa antes de receber pagamentos online.",
				422,
			);
		if (scope.cnpj) await this.provisionMerchant({ ...scope, cnpj: scope.cnpj });
		const card = params as SimpayCardPaymentParams;
		return this.scoped<CanonicalPayment>(scope, "/payments", {
			...chargeBody(params.charge),
			idempotencyKey: params.idempotencyKey,
			paymentMethod: method,
			...(params.merchantDocument ? { merchantDocument: params.merchantDocument } : {}),
			...(method === "CREDIT_CARD" ? { installments: 1 } : {}),
			customer: {
				document: params.document,
				documentType: params.document_type,
				email: params.email,
				name: params.name,
				phone: params.mobile_phone,
			},
			description: params.description,
			expectedTotalCents: params.expectedTotalCents,
			...(method === "CREDIT_CARD"
				? {
						card: {
							bin: card.bin,
							brand: card.brand,
							holderName: card.holder_name,
							installments: card.installments,
							token: card.token,
						},
					}
				: {}),
		});
	}
	/** Buyer total and merchant net for a base; Delivery only charges PIX and card 1x, so no interest is passed. */
	async quotePayment(
		scope: SimpayMerchantScope,
		input: SimpayPaymentQuoteInput,
	): Promise<SimpayPaymentQuote> {
		return this.scoped(scope, "/payments/quote", {
			...chargeBody(input),
			paymentMethod: input.paymentMethod,
			...(input.paymentMethod === "CREDIT_CARD" ? { installments: 1 } : {}),
		});
	}
	async createPixPayment(
		params: SimpayPixPaymentParams,
		scope?: SimpayMerchantReference,
	): Promise<SimpayPixCreateResponse> {
		const result = await this.createPayment(params, scope, "PIX");
		return {
			paymentId: result.paymentId ?? result.transactionId,
			pix_content: result.pixContent ?? null,
			pix_qrcode: result.qrCode ?? null,
			status: result.status,
			transactionId: result.transactionId,
			...amounts(result),
		};
	}
	async createCardPayment(
		params: SimpayCardPaymentParams,
		scope?: SimpayMerchantReference,
	): Promise<SimpayPaymentResponse> {
		const result = await this.createPayment(params, scope, "CREDIT_CARD");
		return {
			coproductionCents: result.coproductionCents ?? 0,
			paymentId: result.paymentId ?? result.transactionId,
			sellerFeeCents: result.simintpayFeeCents ?? 0,
			status: result.status,
			transactionId: result.transactionId,
			...amounts(result),
		};
	}
	async getPaymentAttempt(scope: SimpayMerchantScope, key: string): Promise<CanonicalPayment> {
		return this.scoped(scope, `/payment-attempts/${encodeURIComponent(key)}`);
	}
	/** Cancels a pending PIX; answers its resulting status, which is approved when it had already been paid. */
	async cancelPayment(scope: SimpayMerchantScope, paymentId: string): Promise<{ status: string }> {
		return this.scoped(scope, `/payments/${encodeURIComponent(paymentId)}/cancel`, {});
	}
	async getPaymentStatus(paymentId: string, scope?: SimpayMerchantScope): Promise<SimpayPaymentStatus> {
		if (!scope)
			throw new PaymentProviderError(
				"Simpay",
				"Pagamento histórico exige associação empresarial explícita.",
				422,
			);
		const result = await this.scoped<CanonicalPayment>(scope, `/payments/${encodeURIComponent(paymentId)}`);
		return {
			coproductionCents: result.coproductionCents ?? 0,
			paymentId: result.paymentId ?? result.transactionId,
			sellerFeeCents: result.simintpayFeeCents ?? 0,
			status: result.status,
			...amounts(result),
		};
	}
	async getPixStatusDirect(paymentId: string, scope?: SimpayMerchantScope) {
		return this.getPaymentStatus(paymentId, scope);
	}
	/** `document` narrows balance, processing and eligibility to one CPF/CNPJ; `includeUnattributed` also counts history without a document. */
	async getWithdrawalSummary(
		scope: SimpayMerchantScope,
		document?: SimpayWithdrawalDocument,
	): Promise<SimpayWithdrawalSummary> {
		const query = document
			? `?document=${encodeURIComponent(document.value)}${document.includeUnattributed ? "&includeUnattributed=true" : ""}`
			: "";
		const result = await this.scoped<
			Omit<SimpayWithdrawalSummary, "feePolicy"> & { feePolicy: { fixedCents: number; rate: number } }
		>(scope, `/finance/summary${query}`);
		return {
			...result,
			feePolicy: {
				fixedCents: result.feePolicy.fixedCents,
				percentBasisPoints: Math.round(result.feePolicy.rate * 10000),
			},
		};
	}
	async quoteWithdrawal(
		scope: SimpayMerchantScope,
		grossAmountCents: number,
	): Promise<{ feeCents: number; grossAmountCents: number; netAmountCents: number }> {
		return this.scoped(scope, "/finance/withdrawals/quote", { amountCents: grossAmountCents });
	}
	private withdrawal(
		result: Omit<SimpayWithdrawal, "netAmountCents" | "receiptAvailable"> & {
			amountCents: number;
			receiptAvailable?: boolean;
		},
	): SimpayWithdrawal {
		return {
			...result,
			netAmountCents: result.amountCents,
			receiptAvailable: result.receiptAvailable === true,
		};
	}
	async requestWithdrawal(
		scope: SimpayMerchantScope,
		body: {
			document?: SimpayWithdrawalDocument;
			grossAmountCents: number;
			pixKey: string;
			requestId: string;
		},
	): Promise<SimpayWithdrawal> {
		return this.withdrawal(
			await this.scoped(scope, "/finance/withdrawals", {
				amountCents: body.grossAmountCents,
				document: body.document?.value,
				idempotencyKey: body.requestId,
				includeUnattributed: body.document?.includeUnattributed,
				pixKey: body.pixKey,
			}),
		);
	}
	async listWithdrawals(
		scope: SimpayMerchantScope,
		page: number,
		pageSize: number,
	): Promise<{
		items: SimpayWithdrawal[];
		meta: { page: number; pageSize: number; totalItems: number; totalPages: number };
	}> {
		const result = await this.scoped<{
			data: (Omit<SimpayWithdrawal, "netAmountCents"> & { amountCents: number })[];
			meta: { page: number; limit: number; total: number; totalPages: number };
		}>(scope, `/finance/withdrawals?page=${page}&limit=${pageSize}`);
		return {
			items: result.data.map(row => this.withdrawal(row)),
			meta: {
				page: result.meta.page,
				pageSize: result.meta.limit,
				totalItems: result.meta.total,
				totalPages: result.meta.totalPages,
			},
		};
	}
	async getWithdrawal(scope: SimpayMerchantScope, id: string): Promise<SimpayWithdrawal> {
		return this.withdrawal(await this.scoped(scope, `/finance/withdrawals/${encodeURIComponent(id)}`));
	}
	/** Payment receipt file (image or PDF) of a withdrawal; 404 when absent or hidden by SimIntPay. */
	async getWithdrawalReceipt(
		scope: SimpayMerchantScope,
		id: string,
	): Promise<{ content: Uint8Array<ArrayBuffer>; contentType: string }> {
		const access = await this.access(scope);
		const response = await this.request(
			`${access.path}/finance/withdrawals/${encodeURIComponent(id)}/receipt`,
			{ accept: "*/*", token: access.token },
		);
		if (!response.ok) throw this.failure(response.status, await response.json().catch(() => null));
		return {
			content: new Uint8Array(await response.arrayBuffer()),
			contentType: response.headers.get("content-type") ?? "application/octet-stream",
		};
	}
	async reconcilePayments(
		scope: SimpayMerchantScope,
		paymentIds: string[],
		dryRun: boolean,
	): Promise<SimpayReconciliationResult> {
		return this.scoped(scope, "/finance/reconciliation/payments", { dryRun, paymentIds });
	}
	/** Refunds a paid charge. One already refunded in full answers success, so a full refund can be repeated after a timeout. */
	async refundPayment(
		scope: SimpayMerchantScope,
		paymentId: string,
		input: { amountCents: number; reason?: string },
	): Promise<{ externalId: string }> {
		const result = await this.scoped<{ transactionId: string }>(
			scope,
			`/payments/${encodeURIComponent(paymentId)}/refund`,
			input,
		);
		return { externalId: result.transactionId };
	}
}
export const simpay = new SimpayClient(prisma);
