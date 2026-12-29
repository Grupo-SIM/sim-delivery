const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Whether the address is on this machine. An address without a host (`data:`, `blob:`) never leaves it. */
export function isLocal(address: string | URL): boolean {
	const { hostname } = new URL(address);
	return !hostname || LOOPBACK.has(hostname);
}
