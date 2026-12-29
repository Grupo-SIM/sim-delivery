#!/usr/bin/env bun
/**
 * Read-only check of the deployed stores. Run it after updating the containers. It only sends GET requests: no
 * email, WhatsApp message or order.
 *
 * Usage: bun run check:deploy <domain>=<company-slug> [...]
 *   bun run check:deploy loja.example.com=example
 */
interface Branding {
	companyName: string | null;
	companySlug: string | null;
	fontDisplayUrl: string | null;
	fontFamilyUrl: string | null;
	logoUrl: string | null;
	mobileIconUrl: string | null;
}

const targets = process.argv.slice(2).map(argument => argument.split("="));
if (!targets.length || targets.some(([domain, slug]) => !domain || !slug)) {
	console.error("Usage: bun run check:deploy <domain>=<company-slug> [...]");
	process.exit(1);
}

const get = (url: string, headers: Record<string, string> = {}) =>
	fetch(url, { headers: { "Cache-Control": "no-cache", ...headers }, signal: AbortSignal.timeout(15_000) });

export async function checkStore(site: string, api: string, slug: string): Promise<string[]> {
	const problems: string[] = [];
	const attempt = async (label: string, run: () => Promise<string | undefined>) => {
		const problem = await run().catch(error => (error instanceof Error ? error.message : String(error)));
		if (problem) problems.push(`${label}: ${problem}`);
	};
	const isImage = async (url: string) => {
		const response = await get(url);
		const type = response.headers.get("content-type") ?? "none";
		return response.ok && type.startsWith("image/")
			? undefined
			: `${url} answered ${response.status} ${type}`;
	};

	let branding: Branding | undefined;
	await attempt("page", async () => {
		const response = await get(`${site}/`);
		if (!response.ok) return `status ${response.status}`;
		const icon = /<link[^>]*rel="icon"[^>]*href="([^"]+)"/.exec(await response.text())?.[1];
		return icon ? isImage(new URL(icon, site).href) : "no icon";
	});
	await attempt("branding", async () => {
		const response = await get(`${api}/branding/`, { Origin: site });
		if (!response.ok) return `status ${response.status}`;
		branding = (await response.json()) as Branding;
		if (branding.companySlug !== slug) return `serves "${branding.companySlug}" instead of "${slug}"`;
		const allowed = response.headers.get("access-control-allow-origin");
		return allowed === site ? undefined : `CORS allows ${allowed}`;
	});
	await attempt("units", async () => {
		const response = await get(`${api}/public/units?slug=${encodeURIComponent(slug)}`);
		if (!response.ok) return `status ${response.status}`;
		return ((await response.json()) as unknown[]).length ? undefined : "no unit is published";
	});
	for (const url of new Set([branding?.logoUrl, branding?.mobileIconUrl]))
		if (url) await attempt("icon", () => isImage(new URL(url, api).href));
	for (const url of new Set([branding?.fontFamilyUrl, branding?.fontDisplayUrl]))
		if (url)
			await attempt("font", async () => {
				const response = await get(url, { Origin: site });
				if (!response.ok) return `status ${response.status}`;
				const allowed = response.headers.get("access-control-allow-origin");
				return allowed === site || allowed === "*" ? undefined : `the CDN does not allow ${site}`;
			});
	return problems;
}

let failed = false;
for (const [domain, slug] of targets as [string, string][]) {
	// An explicit origin is accepted to check a local stack; the API then lives in the path given by CHECK_API_URL.
	const site = domain.includes("://") ? domain : `https://${domain}`;
	const problems = await checkStore(site, process.env.CHECK_API_URL ?? `https://api.${domain}`, slug);
	failed ||= problems.length > 0;
	console.log(problems.length ? `${domain}: FAILED\n  ${problems.join("\n  ")}` : `${domain}: ok`);
}
process.exit(failed ? 1 : 0);
