import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Api, startApi } from "../support/api";
import { prisma } from "../support/factories";
import { cookies, until } from "../support/server";

let api: Api;
beforeAll(async () => {
	api = await startApi();
}, 90_000);
afterAll(() => api?.stop());

const event = "POST /users/registration-event";
const MINUTE = 60_000;

const pendingSince = (id: string, minutes: number | null) =>
	prisma.user.update({
		data: { registrationEventPendingAt: minutes === null ? null : new Date(Date.now() - minutes * MINUTE) },
		where: { id },
	});
const isPending = async (id: string) =>
	(await prisma.user.findUniqueOrThrow({ where: { id } })).registrationEventPendingAt !== null;

test("a new account is announced once, however often the screen asks", async () => {
	const email = `${crypto.randomUUID()}@example.test`;
	await api.visitor.call("POST /auth/request-magic-link", { body: { email } });
	const { content } = await until("the link", () => api.backend.mail.mails.find(({ to }) => to === email));
	const token = /[?&]token=([\w-]+)/.exec(content)![1];
	const cookie = cookies(await api.backend.fetch(`/auth/magic-link/verify?token=${token}`));
	const { id } = await prisma.user.findUniqueOrThrow({ where: { email } });

	const answers = await Promise.all(
		Array.from({ length: 4 }, () => api.visitor.call(event, { headers: { cookie } })),
	);
	expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
	expect(answers.filter(({ body }) => body.created).map(({ body }) => body.eventId)).toEqual([
		`registration_${id}`,
	]);
	expect(await isPending(id)).toBe(false);
});

test("an old account, or one created more than 30 minutes ago, is not announced", async () => {
	const { call, user } = await api.asCustomer();
	for (const minutes of [null, 31]) {
		await pendingSince(user.id, minutes);
		expect((await call(event)).body).toEqual({ created: false, eventId: null });
	}
	await pendingSince(user.id, 29);
	expect((await call(event)).body.created).toBe(true);
});

test("asking for one account leaves the others waiting, and nobody signed in is refused", async () => {
	const [asking, other] = [await api.asCustomer(), await api.asCustomer()];
	await pendingSince(asking.user.id, 1);
	await pendingSince(other.user.id, 1);
	await asking.call(event);
	expect(await isPending(other.user.id)).toBe(true);
	expect((await api.visitor.call(event)).status).toBe(401);
	expect(await isPending(other.user.id)).toBe(true);
});
