import { createRouter, RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter/index.css";
import { getBranding, getBrandingQueryKey } from "./lib/api";
import { reactQueryClient } from "./lib/tanstack";
import { captureUtm } from "./lib/utm";
import { discoverCompanySlug } from "./lib/variant";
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

// Every customer screen is scoped by the company slug, so it must be known before the first render.
await discoverCompanySlug(async () => {
	const branding = await getBranding();
	if (branding.companySlug) {
		reactQueryClient.setQueryData(getBrandingQueryKey({ slug: branding.companySlug }), branding);
	}
	return branding.companySlug;
});

createRoot(document.getElementById("root")!).render(
	<StrictMode>
		<Providers>
			<RouterProvider router={router} />
		</Providers>
	</StrictMode>,
);
