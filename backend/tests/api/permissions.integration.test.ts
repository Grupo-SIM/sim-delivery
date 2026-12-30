import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { type Api, type Caller, type CallOptions, startApi } from "../support/api";
import * as create from "../support/factories";
import { sample } from "../support/schema";

/**
 * Every operation against the 8 roles and nobody. The expectations were written by hand from
 * `docs/03-papeis-e-permissoes.md` and `docs/business-rules.md`: importing `shared/permissions` here would make the code
 * confirm itself. A route missing from the tables fails.
 *
 * It proves only who gets past the guard. Which units, orders or customers each one reaches is up to the suite of the
 * module.
 */
const ROLES = [
	"superAdmin",
	"owner",
	"unitOwner",
	"manager",
	"attendant",
	"kitchen",
	"courier",
	"customer",
] as const;
type Role = (typeof ROLES)[number];

interface Action {
	/** Row of the matrix in the document, or the rule that settles it. */
	action: string;
	allowed: readonly Role[];
	operations: string[];
	/** Label of the row of the matrix, when `action` says more than it. */
	row?: string;
	/** Roles no document settles for these routes. Nothing is checked for them until someone decides. */
	unsettled?: readonly Role[];
}

const PLATFORM = ["superAdmin"] as const;
const COMPANY = ["superAdmin", "owner"] as const;
const FINANCE = [...COMPANY, "unitOwner"] as const;
const MANAGEMENT = [...FINANCE, "manager"] as const;
const COUNTER = [...MANAGEMENT, "attendant"] as const;
const PRODUCTION = [...COUNTER, "kitchen"] as const;
const PANEL = [...PRODUCTION, "courier"] as const;
const FLOOR = ["attendant", "kitchen", "courier"] as const;

const ACTIONS: Action[] = [
	{
		action: "Criar/editar empresa",
		allowed: PLATFORM,
		operations: [
			"GET /companies",
			"POST /companies",
			"PATCH /companies/{companyId}",
			"DELETE /companies/{companyId}",
			"POST /companies/{companyId}/owner",
			"PATCH /companies/{companyId}/withdrawal-settings",
		],
	},
	{
		action: "Taxas globais e exceções por empresa: somente superAdmin (regras de negócio)",
		allowed: PLATFORM,
		operations: [
			"GET /platform-fees",
			"POST /platform-fees",
			"GET /platform-fees/by-company-defaults",
			"GET /platform-fees/under-covered-companies",
			"GET /platform-fees/by-company/{companyId}",
			"PUT /platform-fees/by-company/{companyId}",
			"PATCH /platform-fees/{feeId}",
			"DELETE /platform-fees/{feeId}",
			"GET /platform-fees/{feeId}/companies",
			"PUT /platform-fees/{feeId}/companies/{companyId}",
			"DELETE /platform-fees/{feeId}/companies/{companyId}",
		],
	},
	{
		action: "Links curtos: só superAdmin (regras de negócio)",
		allowed: PLATFORM,
		operations: [
			"GET /marketing/utm-links",
			"POST /marketing/utm-links",
			"PATCH /marketing/utm-links/{id}",
			"DELETE /marketing/utm-links/{id}",
		],
	},
	{
		action: "Gerir variantes/branding",
		allowed: COMPANY,
		operations: ["PUT /branding", "POST /branding/whatsapp/session", "POST /branding/whatsapp/disconnect"],
	},
	{
		action: "Configurações de tracking da empresa: só owner e superAdmin (decisão 49)",
		allowed: COMPANY,
		operations: ["GET /branding/tracking-settings"],
	},
	{
		action: "Consultar o WhatsApp da empresa: o documento aceita o painel (decisão 36 só restringe o QR)",
		allowed: PANEL,
		operations: ["GET /branding/whatsapp"],
	},
	{
		action: "QR do WhatsApp da empresa: só owner e superAdmin (decisão 36)",
		allowed: COMPANY,
		operations: ["GET /branding/whatsapp/qr"],
	},
	{
		action: "Criar unidades (e excluir: decisão do usuário)",
		allowed: COMPANY,
		operations: ["POST /units", "DELETE /units/{unitId}"],
		row: "Criar unidades",
	},
	{
		action: "Gerir unidades (dados, horários, entrega)",
		allowed: MANAGEMENT,
		operations: [
			"PATCH /units/{unitId}",
			"PUT /units/{unitId}/hours",
			"POST /neighborhoods",
			"PATCH /neighborhoods/{neighborhoodId}",
			"DELETE /neighborhoods/{neighborhoodId}",
			"GET /neighborhoods/zip-code",
		],
	},
	{
		action: "Config de pagamentos/frete",
		allowed: MANAGEMENT,
		operations: ["PUT /units/{unitId}/delivery-zones", "PUT /units/{unitId}/neighborhoods"],
	},
	{
		action: "Consultar unidades: o documento só trata de gerir",
		allowed: MANAGEMENT,
		operations: [
			"GET /units",
			"GET /units/{unitId}/hours",
			"GET /units/{unitId}/delivery-zones",
			"GET /units/{unitId}/neighborhoods",
			"GET /units/{unitId}/promotional-images",
			"GET /neighborhoods",
		],
		unsettled: FLOOR,
	},
	{
		action: "Conectar WhatsApp da unidade",
		allowed: MANAGEMENT,
		operations: [
			"GET /units/{unitId}/whatsapp",
			"POST /units/{unitId}/whatsapp/session",
			"GET /units/{unitId}/whatsapp/qr",
			"POST /units/{unitId}/whatsapp/disconnect",
		],
	},
	{
		action: "Gerir cardápio (produtos/categorias/tags)",
		allowed: MANAGEMENT,
		operations: [
			"POST /categories",
			"PUT /categories/order",
			"PATCH /categories/{categoryId}",
			"DELETE /categories/{categoryId}",
			"POST /tags",
			"PATCH /tags/{tagId}",
			"DELETE /tags/{tagId}",
			"POST /products",
			"PATCH /products/{productId}",
			"DELETE /products/{productId}",
			"PUT /products/{productId}/units",
			"POST /products/{productId}/option-groups",
			"PUT /products/{productId}/option-groups",
			"POST /products/{productId}/option-groups/copy",
			"PATCH /products/{productId}/option-groups/{groupId}",
			"DELETE /products/{productId}/option-groups/{groupId}",
			"POST /products/{productId}/option-groups/{groupId}/options",
			"PATCH /products/{productId}/option-groups/{groupId}/options/{optionId}",
			"DELETE /products/{productId}/option-groups/{groupId}/options/{optionId}",
			"POST /units/{unitId}/products",
			"PATCH /units/{unitId}/products/{unitProductId}",
			"DELETE /units/{unitId}/products/{unitProductId}",
			"POST /media/{asset}",
			"DELETE /media/{asset}/{filename}",
		],
	},
	{
		action: "attendant consulta catálogo (descrição do papel)",
		allowed: COUNTER,
		operations: [
			"GET /categories",
			"GET /tags",
			"GET /products",
			"GET /products/{productId}/option-groups",
			"GET /products/{productId}/units",
			"GET /units/{unitId}/products",
		],
		unsettled: ["kitchen", "courier"],
	},
	{
		action: "Pausar/retomar venda de produto",
		allowed: COUNTER,
		operations: [
			"PATCH /products/availability",
			"PATCH /products/{productId}/availability",
			"PATCH /products/{productId}/options/{optionId}/availability",
			"PATCH /units/{unitId}/products/availability",
		],
	},
	{
		action: "Gerir cupons/promoções",
		allowed: MANAGEMENT,
		operations: [
			"POST /coupons",
			"PATCH /coupons/{couponId}",
			"DELETE /coupons/{couponId}",
			"POST /discounts",
			"PATCH /discounts/{discountId}",
			"DELETE /discounts/{discountId}",
			"POST /promotional-images",
			"PATCH /promotional-images/{promotionalImageId}",
			"DELETE /promotional-images/{promotionalImageId}",
			"PUT /promotional-images/{promotionalImageId}/units",
			"PUT /units/{unitId}/promotional-images",
		],
	},
	{
		action: "Consultar cupons, promoções e imagens: o documento só trata de gerir e aplicar",
		allowed: MANAGEMENT,
		operations: [
			"GET /coupons",
			"GET /discounts",
			"GET /promotional-images",
			"GET /promotional-images/{promotionalImageId}/units",
			"GET /media/gallery",
		],
		unsettled: FLOOR,
	},
	{
		action: "Ver/gerir pedidos",
		allowed: PANEL,
		operations: ["GET /orders", "GET /orders/events"],
	},
	{
		action: "Métricas de origem dos pedidos: só quem gerencia (decisão do plano 0022)",
		allowed: MANAGEMENT,
		operations: ["GET /orders/origin-metrics"],
	},
	{
		action: "Imprimir recibo (regras de negócio)",
		allowed: PRODUCTION,
		operations: ["GET /orders/{orderId}/receipt"],
	},
	{ action: "Mudar status de pedido", allowed: PANEL, operations: ["PATCH /orders/{orderId}/status"] },
	{
		action: "Encerrar o expediente: quem gerencia e atendente (decisão 37)",
		allowed: COUNTER,
		operations: ["POST /orders/close-day"],
	},
	{
		action: "Estornar: qualquer funcionário que cancela nas próprias unidades (decisão 35)",
		allowed: PANEL,
		operations: ["POST /payments/{orderId}/refund"],
	},
	{
		action: "Ver/gerir clientes",
		allowed: COUNTER,
		operations: ["GET /customers", "GET /customers/{customerId}"],
	},
	{
		action: "Avaliações: sem linha no documento",
		allowed: MANAGEMENT,
		operations: ["GET /reviews", "GET /product-reviews"],
		unsettled: FLOOR,
	},
	{
		action: "Gerir staff (convites/papéis)",
		allowed: MANAGEMENT,
		operations: ["POST /staff", "PATCH /staff/{staffId}", "DELETE /staff/{staffId}"],
	},
	{
		action: "Gerir staff: attendant só atribui cozinheiro/entregador às próprias unidades",
		allowed: COUNTER,
		operations: ["PUT /staff/{staffId}/units"],
		row: "Gerir staff (convites/papéis)",
	},
	{
		action: "Consultar staff: quem gerencia, kitchen e attendant (decisão do plano 0022)",
		allowed: PRODUCTION,
		operations: ["GET /staff"],
	},
	{
		action: "Gerir motoboys / atribuir entregas",
		allowed: COUNTER,
		operations: ["POST /deliveries", "GET /staff/couriers"],
	},
	{
		action: "Entregas: attendant nas unidades dele e courier nas suas (decisão do plano 0022)",
		allowed: [...MANAGEMENT, "attendant", "courier"],
		operations: ["GET /deliveries", "PATCH /deliveries/{deliveryId}/status"],
	},
	{
		action: "Ver dashboard operacional",
		allowed: MANAGEMENT,
		operations: ["GET /reports/summary", "GET /reports/dashboard-analytics", "GET /reports/best-sellers"],
	},
	{
		action: "Ver relatórios financeiros",
		allowed: MANAGEMENT,
		operations: [
			"GET /reports/financial",
			"GET /reports/business",
			"GET /reports/product-profitability",
			"GET /reports/export",
		],
	},
	{
		action: "Carteira e saques: superAdmin e owner (regras de negócio) e unitOwner (descrição do papel)",
		allowed: FINANCE,
		operations: [
			"GET /finance/wallet",
			"POST /finance/withdrawals/quote",
			"POST /finance/withdrawals",
			"GET /finance/withdrawals",
			"GET /finance/withdrawals/{withdrawalId}",
			"GET /finance/withdrawals/{withdrawalId}/receipt",
		],
	},
	{
		action: "attendant consulta estoque (descrição do papel)",
		allowed: COUNTER,
		operations: [
			"GET /inventory/items",
			"GET /inventory/settings",
			"GET /inventory/overview",
			"GET /inventory/movements",
			"GET /products/{productId}/recipe",
			"GET /units/{unitId}/products/{unitProductId}/local-options/{localOptionId}/recipe",
		],
		unsettled: ["kitchen", "courier"],
	},
	{
		action: "Gerir estoque: quem gerencia o catálogo; attendant só consulta e kitchen não cadastra",
		allowed: MANAGEMENT,
		operations: [
			"POST /inventory/items",
			"PATCH /inventory/items/{itemId}",
			"PATCH /inventory/settings",
			"POST /inventory/movements",
			"PUT /products/{productId}/recipe",
			"PUT /units/{unitId}/products/{unitProductId}/local-options/{localOptionId}/recipe",
		],
	},
	{
		action: "Modelo do recibo: outros papéis não o consultam nem alteram (regras de negócio)",
		allowed: MANAGEMENT,
		operations: ["GET /receipt-template", "PUT /receipt-template"],
	},
	{
		action: "Conta e cadastro de cliente: qualquer papel pode ter um (regras de negócio)",
		allowed: ROLES,
		operations: [
			"POST /auth/set-password",
			"POST /users/registration-event",
			"GET /customers/me",
			"POST /customers/me",
			"PATCH /customers/me",
			"POST /customers/me/addresses",
			"PATCH /customers/me/addresses/{addressId}",
			"DELETE /customers/me/addresses/{addressId}",
			"PATCH /customers/me/notification-preferences",
			"GET /cashback/me",
			"GET /loyalty/me",
			"GET /orders/mine",
			"GET /orders/{orderId}/track",
			"POST /orders/drafts/{draftId}/claim",
			"GET /payments/cards",
			"DELETE /payments/cards/{cardId}",
			"GET /payments/status/{token}",
			"GET /payments/status/{token}/events",
			"POST /reviews",
			"POST /product-reviews",
		],
	},
	{
		// The matrix denies it to the panel; the business rules let any account buy with its customer record.
		action: "Fazer pedido (app)",
		allowed: ["customer"],
		operations: ["POST /orders", "POST /payments/pix", "POST /payments/card"],
		unsettled: PANEL,
	},
	{
		action: "Papel e escopo de quem está no painel",
		allowed: PANEL,
		operations: ["GET /me"],
	},
];

/** Open to anyone. The webhooks check a signature instead of a session. */
const PUBLIC = [
	"GET /branding",
	"GET /cep/{cep}",
	"GET /marketing/utm-links/resolve",
	"GET /media/{filename}",
	"GET /public/product-reviews",
	"GET /public/reviews",
	"GET /public/units",
	"GET /public/units/{unitSlug}/menu",
	"POST /auth/request-magic-link",
	"POST /orders/drafts",
	"POST /orders/fees/quote",
	"POST /public/coupons/validate",
	"POST /public/freight/simulate",
];
/** Refuse everyone here, each with a rule of its own, covered by its module. */
const OWN_RULE = [
	"POST /auth/change-email",
	"POST /finance/withdrawals/webhooks/simintpay",
	"POST /integrations/simintpay/{companyId}/events",
	"POST /payments/webhooks/simintpay",
];

/**
 * The document is explicit and the code does otherwise; waiting for a decision. Fixing the code makes the entry fail, so
 * it leaves the list. If the document changes instead, the tables above change with it.
 */
const DIVERGENT: Record<string, Partial<Record<Role, string>>> = {};

let api: Api;
let unit: Awaited<ReturnType<typeof create.unit>>;
const callers = {} as Record<Role, Caller>;

beforeAll(async () => {
	api = await startApi();
	unit = await create.unit(api.company);
	await Promise.all(
		ROLES.map(async role => {
			callers[role] =
				role === "customer"
					? await api.asCustomer()
					: await api.as(role, { units: role === "superAdmin" || role === "owner" ? [] : [unit] });
		}),
	);
}, 90_000);
afterAll(() => api?.stop());

/**
 * A valid request, because the body is checked before the role. Only the unit exists: the other rows are missing, so the
 * calls that get past the guard stop there and leave nothing behind for the next ones.
 */
async function request(name: string): Promise<CallOptions> {
	const operation = api.operations.get(name)!;
	const known = {
		filename,
		slug: api.company.slug,
		unitId: unit.id,
		unitIds: [unit.id],
		unitSlug: unit.slug,
	};
	const fields = (place: string) =>
		Object.fromEntries(
			(operation.parameters ?? [])
				.filter(parameter => parameter.in === place && parameter.required)
				.map(({ name: field, schema }) => [field, String(sample(schema, known, field))]),
		);
	const { body, params } = (await SPECIAL[name]?.()) ?? {};
	const schema = operation.requestBody?.content["application/json"]?.schema;
	const generated = schema && !(body instanceof FormData) ? sample(schema, known) : {};
	return {
		body: body instanceof FormData ? body : schema && { ...(generated as object), ...body },
		params: { ...fields("path"), ...params },
		query: fields("query"),
		record: false,
	};
}

interface Special {
	body?: FormData | object;
	params?: Record<string, string>;
}
const filename = "00000000-0000-0000-0000-000000000000.webp";
/** Fields that decide who may call: the contract alone does not say which values to use. */
const SPECIAL: Record<string, () => Special | Promise<Special>> = {
	"DELETE /media/{asset}/{filename}": () => ({ params: { asset: "product" } }),
	// Each owner deletes one of its own.
	"DELETE /units/{unitId}": async () => ({ params: { unitId: (await create.unit(api.company)).id } }),
	// Without a unit it changes the product of the whole company, which is managing the menu.
	"PATCH /products/{productId}/options/{optionId}/availability": () => ({ body: { unitId: unit.id } }),
	// Unit managers may create these scoped to the unit, never company-wide.
	"POST /coupons": () => ({ body: { unitId: unit.id } }),
	"POST /discounts": () => ({ body: { unitIds: [unit.id] } }),
	"POST /finance/withdrawals": () => ({ body: { unitId: unit.id } }),
	"POST /finance/withdrawals/quote": () => ({ body: { unitId: unit.id } }),
	"POST /media/{asset}": () => {
		const body = new FormData();
		body.set("file", new File(["not an image"], "sample.png", { type: "image/png" }));
		return { body, params: { asset: "product" } };
	},
	"POST /staff": () => ({ body: { role: "kitchen", unitIds: [unit.id] } }),
	// An empty change is accepted from anyone who may edit the tracking.
	"PUT /branding": () => ({ body: { footerText: "Outro rodapé" } }),
};

async function status(caller: Caller, name: string) {
	const answer = await caller.call(name, await request(name));
	await answer.response.body?.cancel().catch(() => undefined);
	return answer.status;
}

/** Cells of the matrix in the document, by row and role. */
async function documentedMatrix() {
	const text = await Bun.file(resolve(import.meta.dir, "../../../docs/03-papeis-e-permissoes.md")).text();
	const start = text.indexOf("| Ação |");
	const [header, , ...rows] = text
		.slice(start, text.indexOf("\n\n", start))
		.split("\n")
		.map(line =>
			line
				.split("|")
				.slice(1, -1)
				.map(cell => cell.trim()),
		);
	return new Map(
		rows.map(([label, ...cells]) => [
			label!,
			new Map(cells.map((cell, index) => [header![index + 1] as Role, cell] as const)),
		]),
	);
}

const isRefused = (code: number) => code === 401 || code === 403;

describe("permissions", () => {
	test("every operation is in one of the tables", () => {
		const listed = [...ACTIONS.flatMap(({ operations }) => operations), ...PUBLIC, ...OWN_RULE].sort();
		expect(listed.filter((name, index) => listed.indexOf(name) !== index)).toEqual([]);
		expect(listed).toEqual([...api.operations.keys()].filter(name => !name.endsWith("/*")).sort());
	});

	test("the tables above say what the matrix of the document says", async () => {
		const matrix = await documentedMatrix();
		const problems = [...matrix].flatMap(([label, cells]) => {
			const actions = ACTIONS.filter(({ action, row = action }) => row === label);
			if (!actions.length) return [`${label}: no operation proves this row`];
			return actions.flatMap(({ action, allowed }) =>
				ROLES.flatMap(role => {
					const cell = cells.get(role);
					if (!cell) return [`${label}: no cell for ${role}`];
					// 🟡 is a limit the action itself explains, such as reading only one's own orders.
					const contradicts = cell.startsWith("✅")
						? !allowed.includes(role)
						: cell === "⛔" && allowed.includes(role);
					return contradicts ? [`${action}: ${role} is ${cell} in the document`] : [];
				}),
			);
		});
		expect(problems).toEqual([]);
	});

	for (const { action, allowed, operations, unsettled = [] } of ACTIONS)
		describe(action, () => {
			test.each(operations)("%s", async name => {
				const answers = await Promise.all(
					ROLES.map(async role => [role, await status(callers[role], name)] as const),
				);
				const wrong = answers.flatMap(([role, code]) => {
					if (unsettled.includes(role)) return [];
					const expected = allowed.includes(role) ? "allowed" : "refused";
					const actual = code === 403 ? "refused" : isRefused(code) ? "signed out" : "allowed";
					if (DIVERGENT[name]?.[role])
						return actual === expected ? [`${role}: matches the document now, remove it from DIVERGENT`] : [];
					return actual === expected ? [] : [`${role}: should be ${expected}, answered ${code}`];
				});
				expect(wrong).toEqual([]);
				expect(await status(api.visitor, name)).toBe(401);
			});
		});

	test.each(PUBLIC)("%s is open to anyone", async name => {
		expect(isRefused(await status(api.visitor, name))).toBe(false);
	});
});

/** Operations reserved to the panel: whoever has only an account is not covered by the scope of a company. */
const PANEL_OPERATIONS = ACTIONS.filter(
	({ allowed }) => !(allowed as readonly Role[]).includes("customer"),
).flatMap(({ operations }) => operations);

describe("isolation", () => {
	test("the owner of another company is refused by every route of the panel", async () => {
		const other = await create.company();
		const outsider = await api.signIn((await create.staff(other, "owner")).email);
		const answers = await Promise.all(
			PANEL_OPERATIONS.map(async name => [name, await status(outsider, name)] as const),
		);
		expect(answers.filter(([, code]) => code !== 403)).toEqual([]);
	});

	test("a unit owner is refused by every route that names a unit not assigned", async () => {
		const mine = await create.unit(api.company);
		const caller = await api.as("unitOwner", { units: [mine] });
		const named = PANEL_OPERATIONS.flatMap(name => {
			const place = api.operations.get(name)?.parameters?.find(({ name: field }) => field === "unitId")?.in;
			const allowed = ACTIONS.some(
				action =>
					action.operations.includes(name) && (action.allowed as readonly Role[]).includes("unitOwner"),
			);
			return place && allowed ? [name] : [];
		});
		expect(named.length).toBeGreaterThan(30);
		const reach = (unitId: string) =>
			Promise.all(
				named.map(async name => {
					const options = await request(name);
					const place = api.operations
						.get(name)!
						.parameters!.find(({ name: field }) => field === "unitId")!.in;
					const answer = await caller.call(name, {
						...options,
						...(place === "path"
							? { params: { ...options.params, unitId } }
							: { query: { ...options.query, unitId } }),
					});
					await answer.response.body?.cancel().catch(() => undefined);
					return [name, answer.status] as const;
				}),
			);
		expect((await reach(unit.id)).filter(([, code]) => code !== 403)).toEqual([]);
		// The same requests get through with the assigned unit, so it is the unit that refuses them.
		expect((await reach(mine.id)).filter(([, code]) => code === 403)).toEqual([]);
	});
});
