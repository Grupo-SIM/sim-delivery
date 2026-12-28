// Read-only HTTP smoke check. Run against a local runtime or a deployed frontend.
const baseUrl = process.argv[2] ?? "http://127.0.0.1:5173";

function check(condition: unknown, message: string): void {
	if (!condition) throw new Error(message);
}

async function get(path: string) {
	const response = await fetch(new URL(path, baseUrl), {
		cache: "no-store",
		headers: { "Cache-Control": "no-cache" },
		signal: AbortSignal.timeout(15_000),
	});
	return { body: await response.text(), response };
}

function expectRevalidation(response: Response) {
	check(/\bno-cache\b/.test(response.headers.get("cache-control") ?? ""), `${response.url} must revalidate`);
}

const { response: index, body: html } = await get("/");
check(index.status === 200, `expected 200 for /, got ${index.status}`);
check(/text\/html/.test(index.headers.get("content-type") ?? ""), "/ must return text/html");
expectRevalidation(index);

const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"?]+\.(?:css|js))"/g)].map(match => match[1]!);
check(
	assets.some(path => path.endsWith(".css")),
	"index must reference a built stylesheet",
);
check(
	assets.some(path => path.endsWith(".js")),
	"index must reference a built script",
);

for (const path of assets) {
	const { response, body } = await get(path);
	check(response.status === 200, `${path}: expected 200, got ${response.status}`);
	check(
		(path.endsWith(".css") ? /text\/css/ : /javascript/).test(response.headers.get("content-type") ?? ""),
		`${path}: unexpected content-type`,
	);
	check(/\bimmutable\b/.test(response.headers.get("cache-control") ?? ""), `${path}: must be immutable`);
	check(!/^\s*<!doctype html/i.test(body), `${path} returned SPA HTML`);
	if (path.endsWith(".css")) {
		check(body.includes(".flex{"), "built CSS must contain Tailwind utilities");
		check(body.includes(".storefront"), "built CSS must contain storefront styles");
	}
}

const { response: configResponse, body: configJs } = await get("/config.js");
check(configResponse.status === 200, `/config.js: expected 200, got ${configResponse.status}`);
check(
	/javascript/.test(configResponse.headers.get("content-type") ?? ""),
	"/config.js must return javascript",
);
check(configJs.includes("__APP_CONFIG__"), "/config.js must define window.__APP_CONFIG__");
expectRevalidation(configResponse);

// Cache-busted probes also catch proxies alternating between stale replicas.
for (const path of [
	"/login",
	"/admin/products",
	...Array.from({ length: 4 }, (_, i) => `/?static-check=${Date.now()}-${i}`),
]) {
	const { response, body } = await get(path);
	check(response.status === 200, `${path}: expected 200, got ${response.status}`);
	check(body === html, `${path} must serve the current SPA entrypoint`);
	expectRevalidation(response);
}

for (const path of ["/assets/__missing__.css", "/assets/__missing__.js", "/__missing__.css"]) {
	const { response, body } = await get(path);
	check(response.status === 404, `${path} must not fall back to the SPA`);
	check(body !== html, `${path} must not return SPA HTML`);
	check(
		/\bno-(?:store|cache)\b/.test(response.headers.get("cache-control") ?? ""),
		`${path}: must not cache 404`,
	);
}

console.log(`Static frontend checks passed: ${baseUrl}`);
