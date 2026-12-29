import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as create from "../support/factories";
import { PASSWORD, prisma } from "../support/factories";
import { type Backend, cookies, startBackend, startHttpFake } from "../support/shared-image";

if (!process.env.TEMPLATE_DISPOSABLE_TEST_RUN) throw new Error("Run it with `bun run test:integration`");

const origin = "https://pedidos.aurora.test";
// Without an address of its own the server would talk to the real provider.
const external = startHttpFake("x-api-key", () => ({}));
let backend: Backend;
let company: Awaited<ReturnType<typeof create.company>>;

const post = (path: string, body: object, headers: Record<string, string> = {}) =>
	backend.fetch(path, { body: JSON.stringify(body), headers: { origin, ...headers }, method: "POST" });
const signIn = (email: string, password: string) => post("/auth/sign-in/email", { email, password });

beforeAll(async () => {
	company = await create.company({
		apiUrl: "https://api.pedidos.aurora.test",
		siteUrl: origin,
		slug: "padaria-aurora",
	});
	backend = await startBackend({
		BETTER_AUTH_SECRETS: "1:local-disposable-test-secret-with-more-than-32-characters",
		COMPANY_SLUG: company.slug,
		DATABASE_URL: process.env.DATABASE_URL!,
		MAIL_DRIVER: "nodemailer",
		MAIL_HOST: "127.0.0.1",
		META_CAPI_ENABLED: "false",
		PHONE_OTP_DRIVER: "console",
		SIMPAY_API_URL: external.url,
		STORAGE_DRIVER: "s3",
		WAHA_BASE_URL: external.url,
		WHATSAPP_DRIVER: "disabled",
	});
}, 90_000);

afterAll(async () => {
	await backend?.stop();
	external.stop();
	await prisma.$disconnect();
});

describe("POST /auth/set-password", () => {
	const newPassword = "chosen-by-the-customer";

	async function signedIn(email: string) {
		const customer = await create.customer(company, { user: { email } });
		const response = await signIn(email, PASSWORD);
		if (!response.ok) throw new Error(`Could not sign in as ${email}: ${response.status}`);
		return { cookie: cookies(response), userId: customer.user.id };
	}

	test("the current password is replaced by the new one", async () => {
		const email = "change@customer.test";
		const { cookie } = await signedIn(email);
		const response = await post("/auth/set-password", { currentPassword: PASSWORD, newPassword }, { cookie });
		expect(response.status).toBe(200);
		expect((await signIn(email, newPassword)).status).toBe(200);
		expect((await signIn(email, PASSWORD)).status).toBe(401);
	});

	test("a missing or wrong current password changes nothing", async () => {
		const email = "wrong@customer.test";
		const { cookie } = await signedIn(email);
		const missing = await post("/auth/set-password", { currentPassword: "", newPassword }, { cookie });
		expect(missing.status).toBe(400);
		expect(await missing.json()).toEqual({ error: "CURRENT_PASSWORD_REQUIRED" });
		const wrong = await post(
			"/auth/set-password",
			{ currentPassword: "not-the-password", newPassword },
			{ cookie },
		);
		expect(wrong.status).toBe(400);
		expect((await signIn(email, PASSWORD)).status).toBe(200);
	});

	test("an account without a password gets its first one", async () => {
		const email = "first@customer.test";
		const { cookie, userId } = await signedIn(email);
		await prisma.account.deleteMany({ where: { userId } });
		const response = await post("/auth/set-password", { currentPassword: "", newPassword }, { cookie });
		expect(response.status).toBe(200);
		expect((await signIn(email, newPassword)).status).toBe(200);
	});

	test("nobody signed in is refused", async () => {
		const response = await post("/auth/set-password", { currentPassword: PASSWORD, newPassword });
		expect(response.status).toBe(401);
	});
});
