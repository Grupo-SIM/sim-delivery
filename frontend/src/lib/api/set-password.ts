import api from "./client-api";

export type SetPasswordError =
	| "CURRENT_PASSWORD_INCORRECT"
	| "CURRENT_PASSWORD_REQUIRED"
	| "INVALID_PASSWORD"
	| "RATE_LIMITED"
	| "UNAUTHORIZED";

export async function setPassword(currentPassword: string | null, newPassword: string) {
	try {
		await api({
			// The contract takes text only; empty means the account has no password yet.
			data: { currentPassword: currentPassword ?? "", newPassword },
			method: "POST",
			url: "/auth/set-password",
		});
		return { error: null } as const;
	} catch (error) {
		const code = (error as { data?: { error?: string } }).data?.error;
		return {
			error:
				code === "CURRENT_PASSWORD_INCORRECT" ||
				code === "CURRENT_PASSWORD_REQUIRED" ||
				code === "INVALID_PASSWORD" ||
				code === "RATE_LIMITED" ||
				code === "UNAUTHORIZED"
					? code
					: "INVALID_PASSWORD",
		} as const;
	}
}
