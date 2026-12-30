import { createdAt } from "../../company";
import { type Context, defineDomain, refuse, reply } from "../domain";

const names: Record<string, string> = { customer: "Maria Silva" };

/** The account of the scenario role. */
function account({ scenario: { company, role } }: Context) {
	return {
		companyId: role === "customer" || role === "superAdmin" ? null : company.slug,
		createdAt,
		email: `${role === "customer" ? "maria" : role.toLowerCase()}@${company.slug}.test`,
		emailVerified: true,
		id: "user",
		image: null as string | null,
		name: names[role] ?? `Pessoa ${role}`,
		phoneNumber: null as string | null,
		phoneNumberVerified: false,
		role: role === "visitor" ? "customer" : role,
		themePreference: null as string | null,
		updatedAt: createdAt,
	};
}

/** An error as Better Auth answers it. */
const authError = (status: number, code: string) => reply(status, { code, message: code });

/** Tokens work once. */
function consume(tokens: string[], token: unknown) {
	const index = tokens.indexOf(String(token));
	if (index >= 0) tokens.splice(index, 1);
	return index >= 0;
}

/** Better Auth: `signedIn` decides the session, `user` is the account that signs in. */
const auth = defineDomain(
	"auth",
	context => ({
		/** Tokens of the sign-in links not used yet. */
		magicLinks: ["link-valido"],
		/** Code sent to any phone; null when the store did not enable the sign-in by phone. */
		otp: "123456" as string | null,
		password: "senha-correta" as string | null,
		/** Tokens of the password links not used yet. */
		resetTokens: ["senha-valido"],
		signedIn: context.scenario.role !== "visitor",
		user: account(context),
	}),
	{
		"GET /auth/get-session": (_, { signedIn, user }) =>
			signedIn
				? {
						session: {
							createdAt,
							expiresAt: "2099-01-01T00:00:00.000Z",
							id: "session",
							token: "token",
							updatedAt: createdAt,
							userId: user.id,
						},
						user,
					}
				: reply(200, null),
		"GET /auth/magic-link/verify": ({ query }, state) => {
			if (!consume(state.magicLinks, query.get("token"))) return authError(401, "INVALID_TOKEN");
			state.signedIn = true;
			return { token: "token", user: state.user };
		},
		"POST /auth/change-email": ({ body }, state) => {
			state.user.email = body.newEmail;
			return { status: true };
		},
		"POST /auth/phone-number/send-otp": (_, state) =>
			state.otp ? { message: "code sent" } : authError(403, "PHONE_LOGIN_NOT_ENABLED"),
		"POST /auth/phone-number/verify": ({ body }, state) => {
			if (body.code !== state.otp) return authError(400, "INVALID_OTP");
			state.signedIn = true;
			state.user.phoneNumber = body.phoneNumber;
			return { status: true, token: "token", user: state.user };
		},
		"POST /auth/request-magic-link": () => ({ status: true }),
		"POST /auth/reset-password": ({ body }, state) => {
			if (!consume(state.resetTokens, body.token)) return authError(400, "INVALID_TOKEN");
			state.password = body.newPassword;
			return { status: true };
		},
		"POST /auth/set-password": ({ body }, state) => {
			if (state.password && !body.currentPassword) return refuse(400, "CURRENT_PASSWORD_REQUIRED");
			if (state.password && body.currentPassword !== state.password)
				return refuse(400, "CURRENT_PASSWORD_INCORRECT");
			state.password = body.newPassword;
			return { status: true };
		},
		"POST /auth/sign-in/email": ({ body }, state) => {
			if (body.email !== state.user.email || body.password !== state.password)
				return refuse(401, "INVALID_EMAIL_OR_PASSWORD");
			state.signedIn = true;
			return { redirect: false, token: "token", user: state.user };
		},
		"POST /auth/sign-out": (_, state) => {
			state.signedIn = false;
			return { success: true };
		},
		"POST /auth/update-user": ({ body }, state) => {
			Object.assign(state.user, body);
			return { status: true };
		},
	},
);
export default auth;
