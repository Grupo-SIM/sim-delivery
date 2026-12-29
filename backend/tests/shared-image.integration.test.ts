import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { adapter, PrismaClient } from "sql";
import {
	type Backend,
	cookies,
	type ReceivedRequest,
	startBackend,
	startHttpFake,
	startMailServer,
	until,
} from "./support/shared-image";

/**
 * One bundle built without a company serves two of them, like the published image. Every output must carry the
 * identity of the company selected by COMPANY_SLUG: never a neutral value, localhost or the other company.
 */
if (!process.env.TEMPLATE_DISPOSABLE_TEST_RUN) throw new Error("Run it with `bun run test:integration`");

const prisma = new PrismaClient({ adapter });
const password = "disposable-password";
const HOUR = 60 * 60_000;

const palette = (primary: string) => ({
	accent: primary,
	accentForeground: "#ffffff",
	background: "#ffffff",
	border: "#dddddd",
	card: "#ffffff",
	cardForeground: "#111111",
	destructive: "#cc0000",
	foreground: "#111111",
	input: "#dddddd",
	muted: "#eeeeee",
	mutedForeground: "#555555",
	popover: "#ffffff",
	popoverForeground: "#111111",
	primary,
	primaryForeground: "#ffffff",
	ring: primary,
	secondary: "#eeeeee",
	secondaryForeground: "#111111",
	success: "#008800",
	surfaceSunken: "#f5f5f5",
	warning: "#aa7700",
});

const identities = {
	a: { color: "#7c3aed", domain: "pedidos.aurora.test", name: "Padaria Aurora", slug: "padaria-aurora" },
	b: { color: "#ea580c", domain: "loja.brisa.test", name: "Sucos Brisa", slug: "sucos-brisa" },
};
type Key = keyof typeof identities;
const keys: Key[] = ["a", "b"];
const other = (key: Key): Key => (key === "a" ? "b" : "a");
const site = (key: Key) => `https://${identities[key].domain}`;
const session = (key: Key, name: string) => `${identities[key].slug}-${name}`;

const mail = await startMailServer();
const waha = startHttpFake("x-api-key", ({ method, path }) => {
	const name = path.split("/")[3];
	if (method !== "GET" || !name) return {};
	return name.endsWith("-expired")
		? { name, status: "SCAN_QR_CODE" }
		: { me: { id: "5581900000000@c.us" }, name, status: "WORKING" };
});
const provider = startHttpFake("x-provisioning-token", ({ path }) => {
	const [, , companyId, action] = path.split("/");
	if (action !== "owner") return undefined;
	return {
		credentials: { accessToken: "token", webhookSecret: "secret" },
		id: `registration-${companyId}`,
		merchant: { id: `merchant-${companyId}` },
		platform: { id: `platform-${companyId}`, tag: `tag-${companyId}` },
		status: "READY",
	};
});

async function seed(key: Key) {
	const { color, name, slug } = identities[key];
	const company = await prisma.company.create({
		data: {
			apiUrl: `https://api.${identities[key].domain}`,
			logoUrl: `https://cdn.${identities[key].domain}/logo.png`,
			name,
			siteUrl: site(key),
			slug,
			themeColors: { dark: palette(color), light: palette(color) },
			whatsAppConnection: {
				create: { connectedPhone: "+5581900000000", sessionName: session(key, "company") },
			},
		},
	});
	const unit = (unitSlug: string, connectedPhone: string | null = "+5581900000000") =>
		prisma.unit.create({
			data: {
				companyId: company.id,
				name: `${name} ${unitSlug}`,
				slug: unitSlug,
				whatsAppConnection: {
					create: { companyId: company.id, connectedPhone, sessionName: session(key, unitSlug) },
				},
			},
		});
	// Same unit slugs in both companies: a query without the company scope would pick the wrong one.
	const accessed = await unit("accessed");
	const ordered = await unit("ordered");
	await unit("expired", null);

	const user = await prisma.user.create({
		data: {
			email: `customer@${slug}.test`,
			id: `customer-${key}`,
			name: `Cliente ${name}`,
			phoneNumber: key === "a" ? "5581911111111" : "5581922222222",
			phoneNumberVerified: true,
		},
	});
	const customer = await prisma.customer.create({ data: { companyId: company.id, userId: user.id } });
	const order = (data: { createdAt?: Date; status: string }) =>
		prisma.order.create({
			data: {
				companyId: company.id,
				customerId: customer.id,
				deliveryCode: "1234",
				deliveryMethod: "pickup",
				subtotal: 1000,
				total: 1000,
				unitId: ordered.id,
				...data,
			},
		});
	const expired = await order({ createdAt: new Date(Date.now() - 2 * HOUR), status: "awaiting_payment" });
	const unpaid = await order({ status: "awaiting_payment" });
	await prisma.payment.create({
		data: { amount: 1000, orderId: unpaid.id, simpayPaymentId: `payment-${key}` },
	});
	const delivered = await order({ status: "entregue" });
	const active = await order({ status: "recebido" });
	const product = await prisma.product.create({
		data: { basePriceCents: 1000, companyId: company.id, slug: "suco", title: `Suco ${name}` },
	});
	const review = {
		comment: `Avaliação ${name}`,
		companyId: company.id,
		customerId: customer.id,
		orderId: delivered.id,
		rating: 5,
	};
	await prisma.review.create({ data: review });
	await prisma.productReview.create({ data: { ...review, productId: product.id } });
	const notification = await prisma.whatsAppNotification.create({
		data: {
			companyId: company.id,
			deduplicationKey: `pending-${key}`,
			message: `Pedido da ${name}`,
			orderStatus: "recebido",
			recipient: "5581933333333",
			sessionName: session(key, "ordered"),
			unitId: ordered.id,
		},
	});
	return { accessed, active, company, customer, expired, notification, ordered, product, unpaid, user };
}

const start = (key: Key) =>
	startBackend({
		ADMIN_EMAIL: "admin@platform.test",
		ADMIN_PASSWORD: password,
		BETTER_AUTH_SECRETS: "1:local-disposable-test-secret-with-more-than-32-characters",
		COMPANY_SLUG: identities[key].slug,
		DATABASE_URL: process.env.DATABASE_URL!,
		MAIL_DRIVER: "nodemailer",
		MAIL_FROM: "pedidos@platform.test",
		MAIL_HOST: "127.0.0.1",
		MAIL_PORT: String(mail.port),
		MEDIA_UNUSED_RETENTION_DAYS: "0",
		META_CAPI_ENABLED: "false",
		OWNER_EMAIL: `owner@${identities[key].slug}.test`,
		OWNER_PASSWORD: password,
		PHONE_OTP_DRIVER: "whatsapp",
		SIMPAY_API_URL: provider.url,
		SIMPAY_CREDENTIALS_ENCRYPTION_KEY: "a".repeat(64),
		SIMPAY_PROVISIONING_TOKEN: `provisioning-token-${key}`,
		STORAGE_DRIVER: "s3",
		WAHA_API_KEY: key,
		WAHA_BASE_URL: waha.url,
		WHATSAPP_DRIVER: "waha",
	});

let data: Record<Key, Awaited<ReturnType<typeof seed>>>;
const backends = {} as Record<Key, Backend>;
const callsBeforeB: { provider: ReceivedRequest[]; waha: ReceivedRequest[] } = { provider: [], waha: [] };
let untouched: { expired: string; notification: string };

const mailTo = (to: string, subject: RegExp) =>
	until(`an email to ${to}`, () => mail.mails.find(each => each.to === to && subject.test(each.content)));

/** What is wrong with an email of the company: a missing link to its site, a neutral value or the other company. */
function identityProblems(content: string, key: Key): string[] {
	const { domain, name } = identities[other(key)];
	const leaked = ["localhost", "127.0.0.1", "Delivery", name, domain].filter(value =>
		content.includes(value),
	);
	return content.includes(site(key)) ? leaked : [`no link to ${site(key)}`, ...leaked];
}

async function signIn(key: Key, email: string) {
	const response = await backends[key].fetch("/auth/sign-in/email", {
		body: JSON.stringify({ email, password }),
		headers: { origin: site(key) },
		method: "POST",
	});
	if (!response.ok) throw new Error(`Could not sign in as ${email}: ${response.status}`);
	return { cookie: cookies(response), origin: site(key) };
}

beforeAll(async () => {
	data = { a: await seed("a"), b: await seed("b") };
	// A runs alone first: whatever happens to the data of B in the meantime was done by the wrong process.
	backends.a = await start("a");
	await until("the workers of A", async () => {
		const [order, notification] = await Promise.all([
			prisma.order.findUniqueOrThrow({ where: { id: data.a.expired.id } }),
			prisma.whatsAppNotification.findUniqueOrThrow({ where: { id: data.a.notification.id } }),
		]);
		const reconciled = provider.requests.some(({ path }) => path.includes(data.a.company.id));
		return order.status === "falta_de_pagamento" && notification.status === "sent" && reconciled;
	});
	untouched = {
		expired: (await prisma.order.findUniqueOrThrow({ where: { id: data.b.expired.id } })).status,
		notification: (
			await prisma.whatsAppNotification.findUniqueOrThrow({ where: { id: data.b.notification.id } })
		).status,
	};
	callsBeforeB.provider = [...provider.requests];
	callsBeforeB.waha = [...waha.requests];
	backends.b = await start("b");
}, 90_000);

afterAll(async () => {
	await Promise.all(Object.values(backends).map(backend => backend.stop()));
	mail.stop();
	waha.stop();
	provider.stop();
	await prisma.$disconnect();
});

describe("background workers", () => {
	test("a process never cancels, notifies or reconciles for another company", async () => {
		expect(untouched).toEqual({ expired: "awaiting_payment", notification: "pending" });
		expect(callsBeforeB.provider.filter(({ path }) => path.includes(data.b.company.id))).toEqual([]);
		expect(JSON.stringify(callsBeforeB.waha)).not.toContain(identities.b.slug);
	});

	test("the pending notification of each company leaves through its own process and session", async () => {
		for (const key of keys) {
			const sent = await until(`the notification of ${key}`, () =>
				waha.requests.find(({ body }) => body?.text === `Pedido da ${identities[key].name}`),
			);
			expect(sent).toMatchObject({ body: { session: session(key, "ordered") }, caller: key });
		}
	});
});

describe.each(keys)("company %s", key => {
	const { color, name, slug } = identities[key];

	test("branding answers the company of the deployment without a slug", async () => {
		const response = await backends[key].fetch("/branding/");
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ companyName: name, companySlug: slug });
	});

	test("the magic link email is branded, opens the site and signs in", async () => {
		const email = `new@${slug}.test`;
		const response = await backends[key].fetch("/auth/request-magic-link", {
			body: JSON.stringify({ email }),
			headers: { origin: site(key) },
			method: "POST",
		});
		expect(response.status).toBe(200);

		const { content, from } = await mailTo(email, /link de acesso/);
		expect(from).toContain(name);
		expect(identityProblems(content, key)).toEqual([]);
		expect(content).toContain(`https://cdn.${identities[key].domain}/logo.png`);
		expect(content.toLowerCase()).toContain(color);

		const link = new URL(
			/https:\/\/[^\s"<]+\/identify\/magic-link\?[^\s"<]+/.exec(content)![0].replace(/\.$/, ""),
		);
		expect(link.origin).toBe(site(key));
		const verified = await backends[key].fetch(
			`/auth/magic-link/verify?token=${link.searchParams.get("token")!.replace(/\.$/, "")}`,
		);
		expect(verified.status).toBe(200);
		const current = await backends[key].fetch("/auth/get-session", {
			headers: { cookie: cookies(verified) },
		});
		expect(await current.json()).toMatchObject({ user: { email } });
	});

	test("the password reset only opens its own site", async () => {
		const email = `owner@${slug}.test`;
		const request = (destination: Key) =>
			backends[key].fetch("/auth/request-password-reset", {
				body: JSON.stringify({ email, redirectTo: `${site(destination)}/reset-password` }),
				headers: { origin: site(key) },
				method: "POST",
			});
		expect((await request(other(key))).status).toBe(403);
		expect((await request(key)).status).toBe(200);
		const { content, from } = await mailTo(email, /reset-password/);
		expect(from).toContain(name);
		expect(identityProblems(content, key)).toEqual([]);
		expect(content).toContain(`${site(key)}/reset-password?token=`);
	});

	test("the order status email is branded and links to the site", async () => {
		const response = await backends[key].fetch(`/orders/${data[key].active.id}/status`, {
			body: JSON.stringify({ status: "retirado" }),
			headers: await signIn(key, `owner@${slug}.test`),
			method: "PATCH",
		});
		expect(response.status).toBe(200);
		const { content, from } = await mailTo(data[key].user.email, /rate\?orderId/);
		expect(from).toContain(name);
		expect(identityProblems(content, key)).toEqual([]);
	});

	test("the owner is asked to reconnect WhatsApp in its own panel", async () => {
		const { content, from } = await mailTo(`owner@${slug}.test`, /QR Code/);
		expect(from).toContain(name);
		expect(identityProblems(content, key)).toEqual([]);
	});

	test("the login code uses the accessed unit, the last order, the company and then any connected unit", async () => {
		const sendCode = async (phoneNumber: string, unitSlug?: string) => {
			const previous = waha.requests.length;
			const response = await backends[key].fetch("/auth/phone-number/send-otp", {
				body: JSON.stringify({ phoneNumber }),
				headers: { origin: site(key), ...(unitSlug ? { "x-unit-slug": unitSlug } : {}) },
				method: "POST",
			});
			const sent = waha.requests
				.slice(previous)
				.filter(({ body }) => String(body?.text).startsWith("Seu código de acesso"));
			return { body: await response.json(), sent, status: response.status };
		};
		const customer = data[key].user.phoneNumber!;
		const stranger = "5581944444444";

		expect((await sendCode(customer, "accessed")).sent).toMatchObject([
			{ body: { session: session(key, "accessed") }, caller: key },
		]);
		expect((await sendCode(customer)).sent).toMatchObject([{ body: { session: session(key, "ordered") } }]);
		expect((await sendCode(stranger)).sent).toMatchObject([{ body: { session: session(key, "company") } }]);

		const { id: companyId } = data[key].company;
		await prisma.companyWhatsAppConnection.delete({ where: { companyId } });
		expect((await sendCode(stranger)).sent).toMatchObject([{ body: { session: session(key, "accessed") } }]);

		await prisma.unitWhatsAppConnection.deleteMany({ where: { companyId } });
		expect(await sendCode(stranger)).toMatchObject({
			body: { code: "PHONE_LOGIN_NOT_ENABLED" },
			sent: [],
			status: 403,
		});
	});

	test("CORS accepts its own site and refuses the other company", async () => {
		const allowed = async (origin: string) =>
			(await backends[key].fetch("/branding/", { headers: { origin } })).headers.get(
				"access-control-allow-origin",
			);
		expect(await allowed(site(key))).toBe(site(key));
		expect(await allowed(site(other(key)))).toBeNull();
	});

	test("public reviews work with and without a slug", async () => {
		for (const path of [
			`/public/reviews?unitId=${data[key].ordered.id}`,
			`/public/product-reviews?productId=${data[key].product.id}`,
		])
			for (const query of ["", `&slug=${slug}`]) {
				const response = await backends[key].fetch(path + query);
				expect(response.status).toBe(200);
				expect(await response.json()).toMatchObject([{ comment: `Avaliação ${name}` }]);
			}
	});
});

test("an owner invited from the panel of another company sets the password in the right site", async () => {
	const email = "invited@sucos-brisa.test";
	const response = await backends.a.fetch(`/companies/${data.b.company.id}/owner`, {
		body: JSON.stringify({ email }),
		headers: await signIn("a", "admin@platform.test"),
		method: "POST",
	});
	expect(response.status).toBe(200);

	const { content } = await mailTo(email, /reset-password/);
	const link = new URL(/https:\/\/[^\s"<]+\/reset-password\?token=[\w-]+/.exec(content)![0]);
	expect(link.origin).toBe(site("b"));

	const newPassword = "chosen-by-the-owner";
	const reset = await backends.b.fetch("/auth/reset-password", {
		body: JSON.stringify({ newPassword, token: link.searchParams.get("token") }),
		headers: { origin: site("b") },
		method: "POST",
	});
	expect(reset.status).toBe(200);
	const login = await backends.b.fetch("/auth/sign-in/email", {
		body: JSON.stringify({ email, password: newPassword }),
		headers: { origin: site("b") },
		method: "POST",
	});
	expect(await login.json()).toMatchObject({ user: { companyId: data.b.company.id, email } });
});
