import { runtimeConfig } from "./runtime-config";

/**
 * Company selected at runtime (/config.js), build time (Tauri inject), local VITE_COMPANY_SLUG or, in the web
 * image shared by several companies, by the API of the current domain (`discoverCompanySlug`).
 * Live binding: read it inside functions, never copy it into a module-level constant.
 */
export let slug = runtimeConfig.companySlug;

const RETRY_DELAYS_MS = [300, 1_000];

/**
 * Asks the API which company it serves when nothing configured one. Without the slug every customer screen stays
 * empty, so a transient failure is retried; a permanent one still lets the app render.
 */
export async function discoverCompanySlug(
	load: () => Promise<string | null | undefined>,
	retryDelaysMs = RETRY_DELAYS_MS,
): Promise<void> {
	if (slug) return;
	for (let attempt = 0; ; attempt++) {
		try {
			slug = (await load())?.trim() || undefined;
			return;
		} catch (error) {
			if (attempt >= retryDelaysMs.length) {
				console.error("Could not discover the company of this domain", error);
				return;
			}
			await new Promise(resolve => setTimeout(resolve, retryDelaysMs[attempt]));
		}
	}
}
