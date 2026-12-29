import { createServer, type Socket } from "node:net";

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
	/** The whole address when the server meant to reach another machine (`backend.outside`). */
	path: string;
	query: Record<string, string>;
}

type Reply = (request: ReceivedRequest) => unknown;

/** Records every request. `reply` returns the JSON body, a `Response`, or undefined for a 503, and can be replaced. */
export function startHttpFake(keyHeader: string, reply: Reply = () => undefined) {
	const requests: ReceivedRequest[] = [];
	const state = { reply };
	const server = Bun.serve({
		async fetch(request) {
			const outside = request.headers.get("x-outside-url");
			const url = new URL(outside ?? request.url);
			const received: ReceivedRequest = {
				body: (await request.json().catch(() => null)) as ReceivedRequest["body"],
				caller: request.headers.get(keyHeader) ?? "",
				method: request.method,
				path: decodeURIComponent(outside ? url.origin + url.pathname : url.pathname),
				query: Object.fromEntries(url.searchParams),
			};
			requests.push(received);
			const body = await state.reply(received);
			if (body instanceof Response) return body;
			return body === undefined
				? Response.json({ message: "unavailable" }, { status: 503 })
				: Response.json(body);
		},
		hostname: "127.0.0.1",
		port: 0,
	});
	return Object.assign(state, {
		requests,
		stop: () => server.stop(true),
		url: `http://127.0.0.1:${server.port}`,
	});
}

/** S3 kept in memory. `objects` is keyed by `<bucket>/<key>`. */
export function startObjectStore() {
	const objects = new Map<string, { bytes: Uint8Array<ArrayBuffer>; type: string }>();
	const server = Bun.serve({
		async fetch(request) {
			const key = decodeURIComponent(new URL(request.url).pathname).slice(1);
			if (request.method === "PUT") {
				const type = request.headers.get("content-type") ?? "application/octet-stream";
				objects.set(key, { bytes: new Uint8Array(await request.arrayBuffer()), type });
				return new Response(null, { headers: { etag: '"1"' } });
			}
			if (request.method === "DELETE") {
				objects.delete(key);
				return new Response(null, { status: 204 });
			}
			const object = objects.get(key);
			return object
				? new Response(object.bytes, { headers: { "content-type": object.type, etag: '"1"' } })
				: new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
		},
		hostname: "127.0.0.1",
		port: 0,
	});
	return { objects, stop: () => server.stop(true), url: `http://127.0.0.1:${server.port}` };
}
