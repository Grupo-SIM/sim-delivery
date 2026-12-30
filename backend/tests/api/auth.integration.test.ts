import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Api, type Caller, startApi } from "../support/api";
import * as create from "../support/factories";
import { PASSWORD, prisma } from "../support/factories";
import { cookies, until } from "../support/server";

let api: Api;
beforeAll(async () => {
	api = await startApi();
	api.backend.waha.reply = () => ({});
}, 90_000);
afterAll(() => api?.stop());

const MINUTE = 60_000;
const newEmail = () => `${crypto.randomUUID()}@example.test`;
const newPhone = () => `55819${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

/** Routes Better Auth answers by itself, which are not in the contract one by one. */
function betterAuth(
	path: string,
	{ body, cookie, ip }: { body?: object; cookie?: string; ip?: string } = {},
) {
	return api.backend.fetch(`/auth/${path}`, {
		body: body && JSON.stringify(body),
		headers: {
			origin: api.company.siteUrl!,
			...(cookie ? { cookie } : {}),
			...(ip ? { "x-forwarded-for": ip } : {}),
		},
		method: body ? "POST" : "GET",
	});
}

/** Account of the session those cookies belong to. */
async function sessionUser(cookie: string) {
	const session = (await (await betterAuth("get-session", { cookie })).json()) as { user?: { id: string } };
	return session?.user && (await prisma.user.findUniqueOrThrow({ where: { id: session.user.id } }));
}

const mailsTo = (email: string) => api.backend.mail.mails.filter(({ to }) => to === email);

describe("POST /auth/request-magic-link", () => {
	const request = "POST /auth/request-magic-link";

	/** Link of the last email sent to the address. */
	async function link(email: string, metadata?: object, typed = email) {
		const before = mailsTo(email).length;
		const { body, status } = await api.visitor.call(request, { body: { email: typed, metadata } });
		if (status !== 200 || !body.status) throw new Error(`The link was refused: ${status}`);
		const { content } = await until("the link", () => mailsTo(email)[before]);
		return new URL(/https:\/\/[^\s"<]+\/identify\/magic-link\?[\w=&%.-]*[\w-]/.exec(content)![0]);
	}
	const open = (url: URL) => betterAuth(`magic-link/verify?token=${url.searchParams.get("token")}`);

	test("whoever has no account gets a link that creates one and signs in, only once", async () => {
		const email = newEmail();
		const url = await link(email, undefined, email.toUpperCase());
		expect(url.origin).toBe(api.company.siteUrl!);
		expect(await prisma.user.count({ where: { email } })).toBe(0);

		const opened = await open(url);
		expect(opened.status).toBe(200);
		expect(await sessionUser(cookies(opened))).toMatchObject({
			companyId: null,
			email,
			emailVerified: true,
			role: "customer",
		});
		const again = await open(url);
		expect(again.ok).toBe(false);
		expect(await prisma.session.count({ where: { user: { email } } })).toBe(1);
	});

	test("whoever has an account enters it, without changing it", async () => {
		const { user } = await create.customer(api.company, { user: { name: "Ana Souza" } });
		const opened = await open(await link(user.email));
		expect(await sessionUser(cookies(opened))).toMatchObject({ id: user.id, name: "Ana Souza" });
	});

	test("the link lasts 30 minutes", async () => {
		const email = newEmail();
		const url = await link(email);
		const { expiresAt, id } = await prisma.verification.findFirstOrThrow({
			where: { value: { contains: email } },
		});
		const minutes = (expiresAt.getTime() - Date.now()) / MINUTE;
		expect(minutes).toBeGreaterThan(29);
		expect(minutes).toBeLessThanOrEqual(30);

		await prisma.verification.update({
			data: { expiresAt: new Date(Date.now() - 1_000) },
			where: { id },
		});
		expect((await open(url)).ok).toBe(false);
		expect(await prisma.user.count({ where: { email } })).toBe(0);
	});

	test("the link takes the buyer back to the store and the cart, never to another site", async () => {
		const draftId = crypto.randomUUID();
		const { searchParams } = await link(newEmail(), { draftId, redirectTo: "/centro", unitId: "centro" });
		expect(Object.fromEntries(searchParams)).toMatchObject({
			draftId,
			redirectTo: "/centro",
			unitId: "centro",
		});
		for (const redirectTo of ["//outro.test", "https://outro.test", "/identify/magic-link"]) {
			const unsafe = await link(newEmail(), { draftId: "nenhum", redirectTo });
			expect([...unsafe.searchParams.keys()]).toEqual(["token"]);
		}
	});

	test("an invalid address is refused and nothing is sent", async () => {
		const sent = api.backend.mail.mails.length;
		const stored = await prisma.verification.count();
		for (const email of ["", "sem-arroba", `${"a".repeat(320)}@example.test`])
			expect((await api.visitor.call(request, { body: { email } })).status).toBe(422);
		expect(api.backend.mail.mails).toHaveLength(sent);
		expect(await prisma.verification.count()).toBe(stored);
	});

	test("the sixth link requested for the same recipient within ten minutes is refused, not another address", async () => {
		const email = newEmail();
		const statuses: number[] = [];
		for (let attempt = 0; attempt < 5; attempt++)
			statuses.push((await api.visitor.call(request, { body: { email } })).status);
		expect(statuses).toEqual([200, 200, 200, 200, 200]);
		const refused = await api.visitor.call(request, { body: { email: email.toUpperCase() } });
		expect(refused).toMatchObject({ body: { error: "RATE_LIMITED" }, status: 429 });
		expect(Number(refused.response.headers.get("retry-after"))).toBeGreaterThan(0);
		expect((await api.visitor.call(request, { body: { email: newEmail() } })).status).toBe(200);
	});
});

/** Asks for a code and returns what WhatsApp received. */
async function sendCode(phoneNumber: string, ip?: string) {
	const before = api.backend.waha.requests.length;
	const response = await betterAuth("phone-number/send-otp", { body: { phoneNumber }, ip });
	const texts = api.backend.waha.requests
		.slice(before)
		.map(({ body }) => String(body?.text ?? ""))
		.filter(text => text.startsWith("Seu código de acesso"));
	return { code: /\d{6}/.exec(texts[0] ?? "")?.[0] ?? "", sent: texts.length, status: response.status };
}
const verifyCode = (phoneNumber: string, code: string) =>
	betterAuth("phone-number/verify", { body: { code, phoneNumber } });

const connection = () => ({ connectedPhone: "+5581900000000", sessionName: crypto.randomUUID() });

describe("code by WhatsApp", () => {
	const connect = () =>
		prisma.companyWhatsAppConnection.upsert({
			create: { companyId: api.company.id, ...connection() },
			update: { connectedPhone: "+5581900000000" },
			where: { companyId: api.company.id },
		});

	test("without a connected number the login by phone is off, even if another company has one", async () => {
		const other = await create.company();
		await prisma.companyWhatsAppConnection.create({ data: { companyId: other.id, ...connection() } });
		expect(await sendCode(newPhone())).toMatchObject({ sent: 0, status: 403 });
	});

	test("the code signs in, creating the account of a new number", async () => {
		await connect();
		const { user } = await create.customer(api.company);
		const known = await sendCode(user.phoneNumber!);
		expect(known).toMatchObject({ sent: 1, status: 200 });
		const entered = await verifyCode(user.phoneNumber!, known.code);
		expect(await sessionUser(cookies(entered))).toMatchObject({ id: user.id });

		const phoneNumber = newPhone();
		const { code } = await sendCode(phoneNumber);
		const created = await verifyCode(phoneNumber, code);
		expect(await sessionUser(cookies(created))).toMatchObject({
			email: `${phoneNumber}@phone.local`,
			phoneNumberVerified: true,
			role: "customer",
		});
		// Used once.
		expect((await verifyCode(phoneNumber, code)).ok).toBe(false);
	});

	test("the third wrong attempt spends the code, which lasts 30 minutes", async () => {
		await connect();
		const phoneNumber = newPhone();
		const { code } = await sendCode(phoneNumber);
		const { expiresAt } = await prisma.verification.findFirstOrThrow({ where: { identifier: phoneNumber } });
		expect(Math.round((expiresAt.getTime() - Date.now()) / MINUTE)).toBe(30);
		const wrong = code === "000000" ? "111111" : "000000";
		for (let attempt = 0; attempt < 3; attempt++)
			expect((await verifyCode(phoneNumber, wrong)).ok).toBe(false);
		expect((await verifyCode(phoneNumber, code)).ok).toBe(false);
		expect(await prisma.user.count({ where: { phoneNumber } })).toBe(0);
	});

	test("an expired code or one of another number does not enter", async () => {
		await connect();
		const [mine, theirs] = [newPhone(), newPhone()];
		const { code } = await sendCode(mine);
		await sendCode(theirs);
		expect((await verifyCode(theirs, code)).ok).toBe(false);
		await prisma.verification.updateMany({
			data: { expiresAt: new Date(Date.now() - 1_000) },
			where: { identifier: mine },
		});
		expect((await verifyCode(mine, code)).ok).toBe(false);
		expect(await prisma.user.count({ where: { phoneNumber: { in: [mine, theirs] } } })).toBe(0);
	});

	test("a number that is not Brazilian is refused without sending", async () => {
		await connect();
		for (const phoneNumber of ["", "123", "+14155550100"])
			expect(await sendCode(phoneNumber)).toMatchObject({ sent: 0, status: 400 });
	});

	test("the sixth code for the same recipient within ten minutes is refused, not another number", async () => {
		await connect();
		const phoneNumber = newPhone();
		const statuses: number[] = [];
		for (let attempt = 0; attempt < 5; attempt++)
			statuses.push((await sendCode(phoneNumber, `192.0.2.${attempt + 1}`)).status);
		expect(statuses).toEqual([200, 200, 200, 200, 200]);
		const refused = await betterAuth("phone-number/send-otp", {
			body: { phoneNumber },
			ip: "192.0.2.20",
		});
		expect(refused.status).toBe(429);
		expect(await refused.json()).toEqual({ error: "RATE_LIMITED" });
		expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
		// Another customer from the same connection is not held back.
		expect((await sendCode(newPhone(), "192.0.2.20")).status).toBe(200);
	});
});

describe("password", () => {
	const signIn = (email: string, password: string, ip?: string) =>
		betterAuth("sign-in/email", { body: { email, password }, ip });

	test("a wrong password or an unknown account do not enter, with the same answer", async () => {
		const { user } = await create.customer(api.company);
		const wrong = await signIn(user.email, "not-the-password");
		const unknown = await signIn(newEmail(), PASSWORD);
		expect([wrong.status, unknown.status]).toEqual([401, 401]);
		expect(await wrong.json()).toEqual(await unknown.json());
		expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
	});

	test("guessing from one address is slowed down, without locking the others out", async () => {
		const { user } = await create.customer(api.company);
		const statuses: number[] = [];
		for (let attempt = 0; attempt < 6; attempt++)
			statuses.push((await signIn(user.email, `guess-${attempt}`, "192.0.2.20")).status);
		expect(statuses[0]).toBe(401);
		expect(statuses.at(-1)).toBe(429);
		expect((await signIn(user.email, PASSWORD, "192.0.2.21")).status).toBe(200);
	});

	test("the reset link sets another password and works once", async () => {
		const { user } = await create.customer(api.company);
		const asked = await betterAuth("request-password-reset", {
			body: { email: user.email, redirectTo: `${api.company.siteUrl}/reset-password` },
		});
		expect(asked.status).toBe(200);
		const { content } = await until("the reset email", () => mailsTo(user.email)[0]);
		const token = /reset-password\?token=([\w-]+)/.exec(content)![1];
		const reset = (newPassword: string) =>
			betterAuth("reset-password", { body: { newPassword, token } }).then(({ status }) => status);
		expect(await reset("curta")).toBe(400);
		expect(await reset("chosen-after-forgetting")).toBe(200);
		expect(await reset("someone-elses-choice")).toBe(400);
		expect((await signIn(user.email, "chosen-after-forgetting")).status).toBe(200);
		expect((await signIn(user.email, PASSWORD)).status).toBe(401);
	});

	test("nobody can sign up as staff", async () => {
		const email = newEmail();
		await betterAuth("sign-up/email", {
			body: { companyId: api.company.id, email, name: "Intruso", password: PASSWORD, role: "owner" },
		});
		expect(await prisma.user.count({ where: { email, role: { not: "customer" } } })).toBe(0);
		expect(await prisma.user.count({ where: { companyId: { not: null }, email } })).toBe(0);
	});
});

describe("POST /auth/set-password", () => {
	const newPassword = "chosen-by-the-customer";
	const setPassword = "POST /auth/set-password";

	test("the current password is replaced by the new one", async () => {
		const { call, user } = await api.asCustomer();
		const { status } = await call(setPassword, { body: { currentPassword: PASSWORD, newPassword } });
		expect(status).toBe(200);
		expect((await api.signIn(user.email, newPassword)).cookie).toBeTruthy();
		await expect(api.signIn(user.email)).rejects.toThrow("401");
	});

	test("a missing or wrong current password changes nothing", async () => {
		const { call, user } = await api.asCustomer();
		const missing = await call(setPassword, { body: { currentPassword: "", newPassword } });
		expect(missing).toMatchObject({ body: { error: "CURRENT_PASSWORD_REQUIRED" }, status: 400 });
		const wrong = await call(setPassword, { body: { currentPassword: "not-the-password", newPassword } });
		expect(wrong).toMatchObject({ body: { error: "CURRENT_PASSWORD_INCORRECT" }, status: 400 });
		expect((await api.signIn(user.email)).cookie).toBeTruthy();
	});

	test("an account without a password gets its first one", async () => {
		const { call, user } = await api.asCustomer();
		await prisma.account.deleteMany({ where: { userId: user.id } });
		const { status } = await call(setPassword, { body: { currentPassword: "", newPassword } });
		expect(status).toBe(200);
		expect((await api.signIn(user.email, newPassword)).cookie).toBeTruthy();
	});

	test("nobody signed in is refused", async () => {
		const { status } = await api.visitor.call(setPassword, {
			body: { currentPassword: PASSWORD, newPassword },
		});
		expect(status).toBe(401);
	});
});

describe("POST /auth/change-email", () => {
	const changeEmail = "POST /auth/change-email";
	/** Signed in by a code sent to the phone, still without an email of its own. */
	async function byPhone(data: { email?: string; phoneNumberVerified?: boolean } = {}) {
		const phoneNumber = newPhone();
		const user = { email: `${phoneNumber}@phone.local`, emailVerified: false, phoneNumber, ...data };
		return api.asCustomer({ user });
	}
	const change = async ({ call }: Pick<Caller, "call">, newEmail: string) =>
		(await call(changeEmail, { body: { newEmail } })).status;
	const emailOf = async (id: string) => (await prisma.user.findUniqueOrThrow({ where: { id } })).email;

	test("whoever entered by phone gives the first email, once", async () => {
		const caller = await byPhone();
		const email = newEmail();
		expect(await change(caller, email)).toBe(200);
		expect(await emailOf(caller.user.id)).toBe(email);
		const { cookie } = await api.signIn(email);
		const again = await api.visitor.call(changeEmail, {
			body: { newEmail: newEmail() },
			headers: { cookie: cookie! },
		});
		expect(again).toMatchObject({ body: { error: "EMAIL_CHANGE_FORBIDDEN" }, status: 403 });
		expect(await emailOf(caller.user.id)).toBe(email);
	});

	test("an account that has an email, or whose phone was not verified, keeps the one it has", async () => {
		for (const caller of [await api.asCustomer(), await byPhone({ phoneNumberVerified: false })]) {
			expect(await change(caller, newEmail())).toBe(403);
			expect(await emailOf(caller.user.id)).toBe(caller.user.email);
		}
	});

	test("an invalid email, or one that belongs to someone else, is not taken", async () => {
		const { user: owner } = await create.customer(api.company);
		const caller = await byPhone();
		expect(await change(caller, "sem-arroba")).toBe(400);
		await change(caller, owner.email);
		expect(await emailOf(caller.user.id)).toBe(caller.user.email);
		expect(await prisma.user.count({ where: { email: owner.email } })).toBe(1);
	});

	test("nobody signed in is refused", async () => {
		expect(await change(api.visitor, newEmail())).toBe(403);
	});
});
