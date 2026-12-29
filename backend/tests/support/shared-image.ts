import { mkdtempSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export interface ReceivedMail {
	/** Decoded headers and parts, ready for `toContain`. */
	content: string;
	from: string;
	to: string;
}

function decodeMail(raw: string): string {
	// SMTP doubles a leading dot of every line.
	const message = raw.replace(/^\.\./gm, ".");
	const quoted = message
		.replace(/=\r?\n/g, "")
		.replace(/(?:=[0-9A-F]{2})+/g, bytes => Buffer.from(bytes.replaceAll("=", ""), "hex").toString("utf8"));
	const encoded = [...message.matchAll(/base64\r\n(?:[^\r\n]+\r\n)*\r\n([A-Za-z0-9+/=\r\n]+)/gi)].map(match =>
		Buffer.from(match[1]!, "base64").toString("utf8"),
	);
	return [quoted, ...encoded].join("\n").replaceAll("&amp;", "&");
}

/** Accepts every message and keeps it in memory. It offers neither TLS nor AUTH, so no credential is sent. */
export async function startMailServer() {
	const mails: ReceivedMail[] = [];
	const sockets = new Set<Socket>();
	const server = createServer(socket => {
		sockets.add(socket);
		socket.on("close", () => sockets.delete(socket));
		let buffer = "";
		let receiving = false;
		let to = "";
		socket.write("220 test\r\n");
		socket.on("data", chunk => {
			buffer += chunk.toString("utf8");
			while (true) {
				const end = buffer.indexOf(receiving ? "\r\n.\r\n" : "\r\n");
				if (end < 0) return;
				const text = buffer.slice(0, end);
				buffer = buffer.slice(end + (receiving ? 5 : 2));
				if (receiving) {
					const content = decodeMail(text);
					mails.push({ content, from: /^From: (.*)$/m.exec(content)?.[1]?.trim() ?? "", to });
					receiving = false;
					socket.write("250 queued\r\n");
				} else if (/^DATA/i.test(text)) {
					receiving = true;
					socket.write("354 go ahead\r\n");
				} else if (/^QUIT/i.test(text)) socket.end("221 bye\r\n");
				else {
					to = /^RCPT TO:<(.+?)>/i.exec(text)?.[1] ?? to;
					socket.write("250 ok\r\n");
				}
			}
		});
	});
	await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
	return {
		mails,
		port: (server.address() as { port: number }).port,
		stop: () => {
			for (const socket of sockets) socket.destroy();
			server.close();
		},
	};
}

export interface ReceivedRequest {
	body: Record<string, unknown> | null;
	/** API key of the caller: every backend process gets its own, so a request can be traced to its company. */
	caller: string;
	method: string;
	path: string;
}

type Reply = (request: ReceivedRequest) => unknown;

/** Records every request; `reply` returns the JSON body, or undefined for a 503. */
export function startHttpFake(keyHeader: string, reply: Reply) {
	const requests: ReceivedRequest[] = [];
	const server = Bun.serve({
		async fetch(request) {
			const received: ReceivedRequest = {
				body: (await request.json().catch(() => null)) as ReceivedRequest["body"],
				caller: request.headers.get(keyHeader) ?? "",
				method: request.method,
				path: decodeURIComponent(new URL(request.url).pathname),
			};
			requests.push(received);
			const body = reply(received);
			return body === undefined
				? Response.json({ message: "unavailable" }, { status: 503 })
				: Response.json(body);
		},
		hostname: "127.0.0.1",
		port: 0,
	});
	return { requests, stop: () => server.stop(true), url: `http://127.0.0.1:${server.port}` };
}

export async function until<T>(
	label: string,
	read: () => Promise<T | undefined | null | false> | T | undefined | null | false,
	timeoutMs = 20_000,
): Promise<T> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const value = await read();
		if (value) return value;
		await Bun.sleep(50);
	}
	throw new Error(`Timed out waiting for ${label}`);
}

function freePort(): number {
	const server = Bun.serve({ fetch: () => new Response(), hostname: "127.0.0.1", port: 0 });
	const { port } = server;
	server.stop(true);
	return port!;
}

const bundle = process.env.TEST_BACKEND_BUNDLE || resolve(import.meta.dir, "../../dist/main.js");

/** Runs the bundle of the image with only the given variables, like a container; no .env file is in reach. */
export async function startBackend(variables: Record<string, string>) {
	const port = freePort();
	const cwd = mkdtempSync(join(tmpdir(), "shared-image-"));
	const child = Bun.spawn([process.execPath, "--no-env-file", bundle], {
		cwd,
		env: {
			HOME: cwd,
			NODE_ENV: "production",
			PATH: process.env.PATH!,
			PORT: String(port),
			STATIC_DIR: join(cwd, "static"),
			...variables,
		},
		stderr: "pipe",
		stdout: "pipe",
	});
	let log = "";
	const collect = async (stream: ReadableStream<Uint8Array>) => {
		const decoder = new TextDecoder();
		for await (const chunk of stream) log += decoder.decode(chunk);
	};
	void collect(child.stdout);
	void collect(child.stderr);
	const url = `http://127.0.0.1:${port}`;
	try {
		await until("the backend to listen", async () => {
			if (child.exitCode !== null) throw new Error(`Backend exited with ${child.exitCode}`);
			return fetch(`${url}/branding/`, { signal: AbortSignal.timeout(2_000) }).then(
				() => true,
				() => false,
			);
		});
	} catch (error) {
		child.kill();
		throw new Error(`${error instanceof Error ? error.message : error}\n${log.slice(-4_000)}`);
	}
	let client = 0;
	return {
		/** Each call comes from another address, so scenarios do not share a rate limit. */
		fetch: (path: string, init: RequestInit = {}) => {
			const headers = new Headers(init.headers);
			headers.set("x-forwarded-for", `10.0.${client >> 8}.${++client & 255}`);
			if (init.body) headers.set("content-type", "application/json");
			return fetch(`${url}${path}`, { redirect: "manual", ...init, headers });
		},
		log: () => log,
		stop: async () => {
			child.kill();
			await child.exited;
		},
	};
}

export type Backend = Awaited<ReturnType<typeof startBackend>>;

/** Session cookies are `Secure`; send them by hand because the test talks plain HTTP. */
export function cookies(response: Response): string {
	return response.headers
		.getSetCookie()
		.map(cookie => cookie.split(";")[0])
		.join("; ");
}
