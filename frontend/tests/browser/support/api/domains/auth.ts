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

/** Better Auth: `signedIn` decides the session, `user` is the account that signs in. */
const auth = defineDomain(
	"auth",
	context => ({
		password: "senha-correta",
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
