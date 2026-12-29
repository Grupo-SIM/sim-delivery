import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { emailBranding } from "./branding";
import { MagicLinkEmail } from "./emails";
import { loadRuntimeDeployment } from "./runtime-deployment";
import type { PrismaInstance } from "./sql";

const company = {
	apiUrl: "https://api.example.com",
	fontFamily: "Montserrat",
	logoUrl: "https://cdn.example.com/logo.png",
	name: "Runtime Company",
	ownerEmail: null,
	siteUrl: "https://example.com",
	slug: "runtime-company",
	themeColors: { light: { primary: "#123456" } },
};

function databaseWith(result: unknown) {
	const findUnique = mock(async () => result);
	return { database: { company: { findUnique } } as unknown as Pick<PrismaInstance, "company">, findUnique };
}

describe("loadRuntimeDeployment", () => {
	const original = structuredClone(emailBranding);

	afterEach(() => {
		Object.assign(emailBranding, original);
		mock.restore();
	});

	it("uses the URLs and email identity of the company selected at runtime", async () => {
		const { database, findUnique } = databaseWith(company);
		const env: Record<string, string | undefined> = { COMPANY_SLUG: "runtime-company" };

		await loadRuntimeDeployment(database, env);

		expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { slug: "runtime-company" } }));
		expect(env).toMatchObject({
			API_URL: "https://api.example.com",
			APP_URL: "https://example.com",
			BETTER_AUTH_URL: "https://api.example.com",
			CORS_WHITELIST: "https://example.com",
		});
		expect(emailBranding).toMatchObject({
			companyName: "Runtime Company",
			logoUrl: "https://cdn.example.com/logo.png",
			themeColors: { primary: "#123456" },
		});

		const sendMail = mock(async (_message: { from: string; html?: string }) => undefined);
		const email = new MagicLinkEmail({ to: "maria@example.com", url: "https://example.com/magic" });
		Object.defineProperty(email, "transport", { value: { sendMail } });
		await email.send();
		expect(sendMail.mock.calls[0]?.[0].from).toContain("Runtime Company");
		expect(sendMail.mock.calls[0]?.[0].html).toContain("https://cdn.example.com/logo.png");
	});

	it("keeps explicit environment values", async () => {
		const env: Record<string, string | undefined> = {
			APP_URL: "https://override.example.com",
			COMPANY_SLUG: "runtime-company",
		};

		await loadRuntimeDeployment(databaseWith(company).database, env);

		expect(env.APP_URL).toBe("https://override.example.com");
		expect(env.CORS_WHITELIST).toBe("https://override.example.com");
	});

	it("still brands emails when the company has no valid URLs", async () => {
		const logged = spyOn(console, "error").mockImplementation(() => undefined);
		const env: Record<string, string | undefined> = { COMPANY_SLUG: "runtime-company" };

		await loadRuntimeDeployment(databaseWith({ ...company, siteUrl: null }).database, env);

		expect(emailBranding.companyName).toBe("Runtime Company");
		expect(env.APP_URL).toBeUndefined();
		expect(logged).toHaveBeenCalled();
	});
});
