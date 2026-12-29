import { isLocal } from "./loopback";

/**
 * In-process tests must replace external providers (SimIntPay, WAHA, S3, CEP) with fakes. A forgotten one fails here
 * instead of reaching a real service. Loaded by the preload (`backend/tests/setup.ts`).
 */

export function assertLocalRequest(input: string | URL | Request): void {
	const url = new URL(input instanceof Request ? input.url : input);
	if (url.protocol.startsWith("http") && !isLocal(url))
		throw new Error(`External request refused in tests: ${url.origin}. Inject a fake provider.`);
}

const original = globalThis.fetch;

globalThis.fetch = Object.assign(
	async (...[input, init]: Parameters<typeof fetch>) => {
		assertLocalRequest(input);
		return original(input, init);
	},
	{
		preconnect: (...[url, options]: Parameters<typeof fetch.preconnect>) => {
			assertLocalRequest(url);
			original.preconnect(url, options);
		},
	},
);
