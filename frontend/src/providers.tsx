import { QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, useEffect, useLayoutEffect } from "react";
import { ToastContainer } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import { ConfirmDialog } from "./components/ui/ConfirmDialog";
import { useBrandingHead } from "./hooks/use-branding-head";
import { useLiveBranding } from "./hooks/use-live-branding";
import { useThemePreference } from "./hooks/use-theme-preference";
import { fontsToCss, loadGoogleFont } from "./lib/google-fonts";
import { syncStatusBarAppearance } from "./lib/native-statusbar";
import { reactQueryClient } from "./lib/tanstack";
import { themeColorsToCss } from "./lib/theme-colors";

export function Providers({ children }: { children: ReactNode }) {
	return (
		<QueryClientProvider client={reactQueryClient}>
			<BrandedProviders>{children}</BrandedProviders>
		</QueryClientProvider>
	);
}
function BrandedProviders({ children }: { children: ReactNode }) {
	const {
		allowThemeToggle,
		companyName,
		defaultTheme,
		fontDisplay,
		fontDisplayUrl,
		fontFamily,
		fontDisplayScale,
		fontDisplayWeight,
		fontFamilyScale,
		fontFamilyUrl,
		fontFamilyWeight,
		logoUrl,
		mobileIconUrl,
		themeColors,
	} = useLiveBranding();
	useBrandingHead({ companyName, logoUrl, mobileIconUrl });
	const { mode } = useThemePreference(allowThemeToggle, defaultTheme);
	useLayoutEffect(() => {
		document.documentElement.classList.toggle("dark", mode === "dark");
		document.documentElement.classList.toggle("light", mode === "light");
		document.documentElement.style.colorScheme = mode;
		syncStatusBarAppearance(mode);
	}, [mode]);
	useEffect(() => {
		let style = document.getElementById("live-branding-theme") as HTMLStyleElement | null;
		if (!style) {
			style = document.createElement("style");
			style.id = "live-branding-theme";
			document.head.appendChild(style);
		}
		style.textContent = themeColorsToCss(themeColors);
	}, [themeColors]);
	useEffect(() => {
		if (!fontFamilyUrl) loadGoogleFont(fontFamily);
		if (!fontDisplayUrl) loadGoogleFont(fontDisplay);
		let style = document.getElementById("live-branding-fonts") as HTMLStyleElement | null;
		if (!style) {
			style = document.createElement("style");
			style.id = "live-branding-fonts";
			document.head.appendChild(style);
		}
		style.textContent = fontsToCss(fontFamily, fontDisplay, fontFamilyUrl, fontDisplayUrl, {
			displayScale: fontDisplayScale,
			displayWeight: fontDisplayWeight,
			familyScale: fontFamilyScale,
			familyWeight: fontFamilyWeight,
		});
	}, [
		fontDisplay,
		fontDisplayScale,
		fontDisplayUrl,
		fontDisplayWeight,
		fontFamily,
		fontFamilyScale,
		fontFamilyUrl,
		fontFamilyWeight,
	]);
	return (
		<>
			{children}
			<ConfirmDialog />
			<ToastContainer autoClose={4000} position="top-right" theme={mode} />
		</>
	);
}
