import staticPlugin from "@elysiajs/static";
import { timeConversion } from "@hyoretsu/utils";
import Elysia, { t } from "elysia";
import { envSchema } from "@/env";
import { RequestMagicLink } from "@/modules/users/useCases/RequestMagicLink";
import { DomainError } from "@/shared/errors/DomainError";
import { auth } from "@/shared/infra/betterAuth";
import { prisma } from "@/shared/infra/sql";
import { createCors } from "./cors";
import { GlobalPlugin } from "./global";
import { OpenAPI } from "./openapi";
import { consume } from "./rateLimit";

export const app = new Elysia({ normalize: "typebox" })
	.env(envSchema)
	.onError(({ error, set }) => {
		if (error instanceof DomainError) {
			set.status = error.status;

			return {
				...(error.description && { description: error.description }),
				error: error.message,
			};
		}
	})
	.use([
		createCors(process.env.NODE_ENV === "production", process.env.CORS_WHITELIST),
		staticPlugin({
			assets: process.env.STATIC_DIR!,
			prefix: "/static",
		}),
		GlobalPlugin,
	])
	.post(
		"/auth/request-magic-link",
		async ({ body, request, set }) => {
			const limit = consume(request, {
				key: body.email.trim().toLowerCase(),
				keyPrefix: "auth-magic-link",
				max: 5,
				windowMs: timeConversion(10, "minutes", "milliseconds"),
			});
			if (!limit.allowed) {
				set.status = 429;
				if (limit.retryAfterSeconds) set.headers["Retry-After"] = String(limit.retryAfterSeconds);
				return { error: "RATE_LIMITED" };
			}
			const requestMagicLink = new RequestMagicLink(prisma.user, async input => {
				await auth.api.signInMagicLink({ body: input, headers: request.headers });
			});

			await requestMagicLink.execute(body);
			return { status: true };
		},
		{
			body: t.Object({
				email: t.String({ format: "email", maxLength: 320 }),
				metadata: t.Optional(t.Record(t.String(), t.Unknown())),
			}),
			response: {
				200: t.Object({ status: t.Boolean() }),
				429: t.Object({ error: t.String() }),
			},
		},
	)
	.post(
		"/auth/set-password",
		async ({ body, request, set }) => {
			const session = await auth.api.getSession({ headers: request.headers });
			if (!session?.user) {
				set.status = 401;
				return { error: "UNAUTHORIZED" };
			}
			const accounts = await prisma.account.findMany({
				select: { password: true },
				where: { providerId: "credential", userId: session.user.id },
			});
			const hasPassword = accounts.some(account => !!account.password);
			if (hasPassword) {
				if (!body.currentPassword) {
					set.status = 400;
					return { error: "CURRENT_PASSWORD_REQUIRED" };
				}
				// As a response: a thrown refusal would reach the client with status 200.
				const response = await auth.api.changePassword({
					asResponse: true,
					body: { currentPassword: body.currentPassword, newPassword: body.newPassword },
					headers: request.headers,
				});
				if (response.status === 400) {
					const error = (await response
						.clone()
						.json()
						.catch(() => null)) as { code?: string } | null;
					if (error?.code === "INVALID_PASSWORD") {
						set.status = 400;
						return { error: "CURRENT_PASSWORD_INCORRECT" };
					}
				}
				return response;
			}

			return auth.api.setPassword({
				asResponse: true,
				body: { newPassword: body.newPassword },
				headers: request.headers,
			});
		},
		{
			body: t.Object({ currentPassword: t.Optional(t.String()), newPassword: t.String() }),
			response: t.Any(),
		},
	)
	.post(
		"/auth/change-email",
		async ({ request, set }) => {
			const session = await auth.api.getSession({ headers: request.headers });
			const canSetInitialEmail =
				session?.user.phoneNumberVerified && session.user.email.endsWith("@phone.local");

			if (!canSetInitialEmail) {
				set.status = 403;
				return { error: "EMAIL_CHANGE_FORBIDDEN" };
			}

			return auth.handler(request);
		},
		{ response: t.Any() },
	)
	.all(
		"/auth/*",
		async ({ request, set }) => {
			if (new URL(request.url).pathname.endsWith("/auth/phone-number/send-otp")) {
				let recipient: string | undefined;
				try {
					const body = (await request.clone().json()) as { phoneNumber?: unknown };
					if (typeof body?.phoneNumber === "string") recipient = body.phoneNumber.replace(/\D/g, "");
				} catch {
					// An unreadable body is refused by Better Auth; the generic per-IP limit still applies.
				}
				const otpOutcome = consume(request, {
					key: recipient,
					keyPrefix: "auth-phone-otp",
					max: 5,
					windowMs: timeConversion(10, "minutes", "milliseconds"),
				});
				if (!otpOutcome.allowed) {
					set.status = 429;
					if (otpOutcome.retryAfterSeconds) set.headers["Retry-After"] = String(otpOutcome.retryAfterSeconds);
					return { error: "RATE_LIMITED" };
				}
			}
			const outcome = consume(request, {
				keyPrefix: "auth",
				max: 1000,
				windowMs: timeConversion(1, "minutes", "milliseconds"),
			});

			if (!outcome.allowed) {
				set.status = 429;
				if (outcome.retryAfterSeconds) {
					set.headers["Retry-After"] = String(outcome.retryAfterSeconds);
				}
				return { error: "RATE_LIMITED" };
			}

			return auth.handler(request);
		},
		{ response: t.Any() },
	)
	.use(OpenAPI);
