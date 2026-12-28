import { branding } from "./branding";

/** Values the deployment can set per environment in `/config.js` (see frontend/public/config.js). */
export interface AppConfig {
	apiUrl?: string;
	cdnUrl?: string;
	companySlug?: string;
	siteUrl?: string;
}

declare global {
	interface Window {
		__APP_CONFIG__?: AppConfig;
	}
}

const trimmed = (value: string | null | undefined) => value?.trim().replace(/\/+$/, "") || undefined;

export function resolveRuntimeConfig(
	injected: AppConfig | undefined,
	staticBranding: Pick<typeof branding, "apiUrl" | "companySlug" | "siteUrl">,
	env: { VITE_API_URL?: string; VITE_APP_URL?: string; VITE_CDN_URL?: string; VITE_COMPANY_SLUG?: string },
	origin = "",
) {
	return {
		apiUrl: trimmed(injected?.apiUrl) ?? trimmed(staticBranding.apiUrl) ?? trimmed(env.VITE_API_URL) ?? "",
		cdnUrl: trimmed(injected?.cdnUrl) ?? trimmed(env.VITE_CDN_URL),
		companySlug:
			trimmed(injected?.companySlug) ?? trimmed(staticBranding.companySlug) ?? trimmed(env.VITE_COMPANY_SLUG),
		siteUrl:
			trimmed(injected?.siteUrl) ??
			trimmed(staticBranding.siteUrl) ??
			trimmed(env.VITE_APP_URL) ??
			trimmed(origin) ??
			"",
	};
}

const injected: AppConfig | undefined = typeof window !== "undefined" ? window.__APP_CONFIG__ : undefined;

export const runtimeConfig = resolveRuntimeConfig(
	injected,
	branding,
	import.meta.env,
	typeof window !== "undefined" ? window.location.origin : "",
);
