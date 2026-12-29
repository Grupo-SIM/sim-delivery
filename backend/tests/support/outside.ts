/**
 * Preloaded into every server a test starts (see `startBackend`). Some external addresses are written in the code (CEP,
 * maps, Meta) or are its default (SimIntPay), so no variable can redirect them. Every request that would leave this
 * machine goes to the `outside` fake instead, which receives the original address.
 */
import { isLocal } from "./loopback";

const outside = process.env.TEST_OUTSIDE_URL;
if (!outside || !isLocal(outside)) throw new Error("TEST_OUTSIDE_URL has to be a fake on this machine");
const original = globalThis.fetch;

globalThis.fetch = Object.assign(
	async (...[input, init]: Parameters<typeof fetch>) => {
		const request = input instanceof Request ? new Request(input, init) : new Request(String(input), init);
		if (isLocal(request.url)) return original(input, init);
		const headers = new Headers(request.headers);
		headers.set("x-outside-url", request.url);
		const body = request.body ? await request.arrayBuffer() : undefined;
		return original(outside, { body, headers, method: request.method, signal: request.signal });
	},
	{ preconnect: () => undefined },
);
