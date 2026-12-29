import { runtimeConfig } from "./runtime-config";

/**
 * Company selected at runtime (/config.js), build time (Tauri inject), local VITE_COMPANY_SLUG or, in the web
 * image shared by several companies, by the API of the current domain (`discoverCompanySlug`).
 * Live binding: read it inside functions, never copy it into a module-level constant.
 */
export let slug = runtimeConfig.companySlug;

/** Asks the API which company it serves when nothing configured one. Failures keep the app rendering. */
export async function discoverCompanySlug(load: () => Promise<string | null | undefined>): Promise<void> {
	if (slug) return;
	try {
		slug = (await load())?.trim() || undefined;
	} catch (error) {
		console.error("Could not discover the company of this domain", error);
	}
}
