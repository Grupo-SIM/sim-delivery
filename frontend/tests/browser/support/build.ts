import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import type { Route } from "@playwright/test";

/** Set by scripts/test-browser.ts; a direct `playwright test` uses the last build of that script. */
const configured = process.env.PLAYWRIGHT_DIST || join(import.meta.dirname, "../../../build/browser/current");
if (!existsSync(configured))
	throw new Error("No build to test. Run `bun run test:browser --build-only` once, or set PLAYWRIGHT_DIST.");

/** Resolved once: a new build published during the run must not change the files being tested. */
export const dist = realpathSync(configured);

const contentTypes: Record<string, string> = {
	".css": "text/css",
	".html": "text/html",
	".js": "text/javascript",
	".mjs": "text/javascript",
	".mp3": "audio/mpeg",
	".png": "image/png",
	".svg": "image/svg+xml",
	".woff2": "font/woff2",
};

/** Same rules as the static server of the image: files, a 404 for missing assets, the page for everything else. */
export function serveBuild(route: Route, path: string, config: object) {
	if (path === "/config.js")
		return route.fulfill({
			body: `window.__APP_CONFIG__ = ${JSON.stringify(config)};`,
			contentType: "text/javascript",
		});
	const file = join(dist, path);
	const exists = existsSync(file) && statSync(file).isFile();
	if (!exists && extname(path)) return route.fulfill({ status: 404 });
	const served = exists ? file : join(dist, "index.html");
	return route.fulfill({ body: readFileSync(served), contentType: contentTypes[extname(served)] });
}
