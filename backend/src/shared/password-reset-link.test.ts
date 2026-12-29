import { describe, expect, it } from "bun:test";
import { buildPasswordResetLink } from "./password-reset-link";

const apiLink = "https://api.one.com/auth/reset-password/abc";

describe("buildPasswordResetLink", () => {
	it("opens the site of the invited company, even when another company's API sent it", () => {
		const callback = encodeURIComponent("https://two.com/reset-password");
		expect(buildPasswordResetLink(`${apiLink}?callbackURL=${callback}`, "abc")).toBe(
			"https://two.com/reset-password?token=abc",
		);
	});

	it("keeps the API link without an absolute destination", () => {
		expect(buildPasswordResetLink(`${apiLink}?callbackURL=`, "abc")).toBe(`${apiLink}?callbackURL=`);
		expect(buildPasswordResetLink(`${apiLink}?callbackURL=%2Freset`, "abc")).toBe(
			`${apiLink}?callbackURL=%2Freset`,
		);
	});
});
