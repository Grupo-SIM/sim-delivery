import { createRootRoute, Outlet, useRouterState } from "@tanstack/react-router";
import { ConsentPreferences, CookieBanner } from "@/components/consent";
import { DesktopUpdateBanner } from "@/components/desktop";
import { ImpersonationBanner } from "@/components/impersonation";
import { useLiveBranding } from "@/hooks/use-live-branding";
import { useTracking } from "@/hooks/use-tracking";
import { useSyncSession } from "@/hooks/useSyncSession";
import { useGetPublicUnits } from "@/lib/api";
import { slug } from "@/lib/variant";
import { useConsentStore } from "@/stores/consent";
import { useAutoPrintOrders } from "./admin/orders/use-auto-print-orders";

function RootComponent() {
	useSyncSession();
	// Staff-only and whole-app: orders keep printing on the menu, storefront and every admin screen.
	useAutoPrintOrders();
	const preferencesOpen = useConsentStore(state => state.preferencesOpen);
	const { pathname, unitSlug } = useRouterState({
		select: state => {
			const match = [...state.matches].reverse().find(item => "unitId" in item.params);
			return {
				pathname: state.location.pathname,
				unitSlug: match ? String((match.params as { unitId?: string }).unitId ?? "") : undefined,
			};
		},
	});
	const { data: publicUnits } = useGetPublicUnits(
		{ slug },
		{ query: { enabled: Boolean(slug), staleTime: 5 * 60 * 1000 } },
	);
	const activeUnit = unitSlug
		? publicUnits?.find(unit => unit.slug === unitSlug)
		: pathname === "/" && publicUnits?.length === 1
			? publicUnits[0]
			: undefined;

	const branding = useLiveBranding();
	useTracking({
		ga4Id: branding.ga4Id,
		gtmId: branding.gtmId,
		metaPixelId: activeUnit?.metaPixelId || branding.metaPixelId,
	});

	return (
		<div className="min-h-screen bg-background text-foreground">
			<ImpersonationBanner />
			<main>
				<Outlet />
			</main>
			<DesktopUpdateBanner />
			<CookieBanner />
			{preferencesOpen && <ConsentPreferences />}
		</div>
	);
}

export const Route = createRootRoute({
	component: RootComponent,
});
