import { useEffect } from "react";
import { cdnResizedUrl } from "@/lib/media-url";

interface BrandingHead {
	companyName: string;
	logoUrl?: string | null;
	mobileIconUrl?: string | null;
}

function setIcon(rel: string, href: string) {
	let link = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
	if (!link) {
		link = document.createElement("link");
		link.rel = rel;
		document.head.append(link);
	}
	link.removeAttribute("type");
	link.href = href;
}

/** The web image serves every company with one index.html, so the tab title and icons come from the live branding. */
export function useBrandingHead({ companyName, logoUrl, mobileIconUrl }: BrandingHead) {
	useEffect(() => {
		if (companyName) document.title = companyName;
	}, [companyName]);

	useEffect(() => {
		const tabIcon = logoUrl || mobileIconUrl;
		const homeScreenIcon = mobileIconUrl || logoUrl;
		if (tabIcon) setIcon("icon", cdnResizedUrl(tabIcon, 128));
		if (homeScreenIcon) setIcon("apple-touch-icon", cdnResizedUrl(homeScreenIcon, 192));
	}, [logoUrl, mobileIconUrl]);
}
