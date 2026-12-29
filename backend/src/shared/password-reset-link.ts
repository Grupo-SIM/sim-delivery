/**
 * Better Auth's link goes through this API and only redirects to this company's own site, so an owner invited to
 * another company got an error. The reset page needs just the token: link straight to it. `callbackURL` was already
 * checked against the trusted origins when the request came from a client.
 */
export function buildPasswordResetLink(apiLink: string, token: string): string {
	const target = new URL(apiLink).searchParams.get("callbackURL");
	if (!target || !URL.canParse(target)) return apiLink;
	const link = new URL(target);
	link.searchParams.set("token", token);
	return link.href;
}
