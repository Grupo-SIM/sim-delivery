import { createRouter, RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter/index.css";
import { getBranding, getBrandingQueryKey } from "./lib/api";
import { branding as staticBranding } from "./lib/branding";
import { reactQueryClient } from "./lib/tanstack";
import { captureUtm } from "./lib/utm";
import { discoverCompanySlug, slug } from "./lib/variant";
import { Providers } from "./providers";
import { routeTree } from "./routeTree.gen";
import "./i18n/config";
import "./globals.css";

// Before the router exists: no redirect or route change can lose the UTMs of the first load.
captureUtm();

const router = createRouter({
	context: {
		queryClient: reactQueryClient,
	},
	defaultPreload: "intent",
	// 0 forced every hover-intent preload to re-run beforeLoad (and its authClient.getSession()
	// call) from scratch, flooding /auth/get-session. Match the server's cookieCache maxAge (60s)
	// so repeated hovers within that window reuse the last preload instead of refetching.
	defaultPreloadStaleTime: 60_000,
	routeTree,
	// Back/forward (including closing URL-backed modals) restores each history entry's scroll
	// instead of the router resetting the page to the top.
	scrollRestoration: true,
});

declare module "@tanstack/react-router" {
	interface Register {
		router: typeof router;
	}
}

async function loadBranding() {
	const branding = await getBranding(slug ? { slug } : undefined);
	const companySlug = branding.companySlug ?? slug;
	if (companySlug) reactQueryClient.setQueryData(getBrandingQueryKey({ slug: companySlug }), branding);
	return branding.companySlug;
}

if (slug) {
	// The shared web image has no company baked in: get the real brand before the first paint instead of flashing
	// neutral colors and the name "Delivery". The app still opens when the API is slow or offline.
	if (!staticBranding.companySlug) {
		await Promise.race([
			loadBranding().catch(() => undefined),
			new Promise(resolve => setTimeout(resolve, 3_000)),
		]);
	}
} else {
	// Every customer screen is scoped by the company slug, so it must be known before the first render.
	await discoverCompanySlug(loadBranding);
}

createRoot(document.getElementById("root")!).render(
	<StrictMode>
		<Providers>
			<RouterProvider router={router} />
		</Providers>
	</StrictMode>,
);
