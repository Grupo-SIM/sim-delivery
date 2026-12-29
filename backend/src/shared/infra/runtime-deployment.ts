import {
	applyDeploymentDefaults,
	createDeploymentDefaults,
	type DeploymentDefaults,
	deploymentCompanySelect,
} from "../deployment-config";
import { createEmailBranding } from "../email-branding";
import { emailBranding } from "./branding";
import { deploymentDefaults } from "./deployment-defaults";
import type { PrismaInstance } from "./sql";

/**
 * One backend image serves every company, so the URLs and the email identity come from the company of
 * COMPANY_SLUG at startup instead of from the build. Explicit environment values still win.
 */
export async function loadRuntimeDeployment(
	database: Pick<PrismaInstance, "company">,
	env: Record<string, string | undefined> = process.env,
): Promise<void> {
	const slug = env.COMPANY_SLUG?.trim() || deploymentDefaults.COMPANY_SLUG;
	if (!slug) {
		console.warn("COMPANY_SLUG not set; emails and links use neutral defaults.");
		return;
	}

	const company = await database.company.findUnique({ select: deploymentCompanySelect, where: { slug } });
	if (!company) {
		console.error(`Company "${slug}" not found; emails and links use neutral defaults.`);
		return;
	}

	Object.assign(emailBranding, createEmailBranding(company));

	let defaults: DeploymentDefaults = { COMPANY_SLUG: company.slug };
	try {
		defaults = createDeploymentDefaults(company);
	} catch (error) {
		// Keep the store online; only links to the site depend on these settings.
		console.error(`Invalid deployment settings of company "${slug}":`, error);
	}
	applyDeploymentDefaults(env, defaults);
}
