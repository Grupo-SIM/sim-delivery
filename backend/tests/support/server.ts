import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { startHttpFake, startMailServer, startObjectStore } from "./fakes";
import { isLocal } from "./loopback";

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

/** Services a server talks to. A variable naming anything outside this machine is refused, never used. */
const SERVICES = ["DATABASE_URL", "S3_ENDPOINT", "SIMPAY_API_URL", "TEST_OUTSIDE_URL", "WAHA_BASE_URL"];

function assertLocalServices(variables: Record<string, string>) {
	const addresses = [
		...SERVICES.map(name => [name, variables[name]] as const),
		["MAIL_HOST", `smtp://${variables.MAIL_HOST}`] as const,
	];
	for (const [name, address] of addresses)
		if (!address || !isLocal(address)) throw new Error(`${name} of a test server has to be on this machine`);
}

/**
 * Runs the bundle of the image with only the given variables, like a container; no .env file is in reach.
 *
 * Each server gets its own fakes of SimIntPay, WAHA, SMTP and S3, and whatever else would leave this machine reaches
 * `outside`. Pass a variable to share a fake between servers.
 */
export async function startBackend(variables: Record<string, string>) {
	const mail = await startMailServer();
	const simpay = startHttpFake("x-provisioning-token");
	const waha = startHttpFake("x-api-key");
	const outside = startHttpFake("authorization");
	const storage = startObjectStore();
	const stopFakes = () => {
		for (const fake of [mail, simpay, waha, outside, storage]) fake.stop();
	};
	const port = freePort();
	const cwd = mkdtempSync(join(tmpdir(), "shared-image-"));
	const env: Record<string, string> = {
		BETTER_AUTH_SECRETS: "1:local-disposable-test-secret-with-more-than-32-characters",
		DATABASE_URL: process.env.DATABASE_URL!,
		HOME: cwd,
		MAIL_DRIVER: "nodemailer",
		MAIL_FROM: "pedidos@platform.test",
		MAIL_HOST: "127.0.0.1",
		MAIL_PORT: String(mail.port),
		META_CAPI_ENABLED: "false",
		NODE_ENV: "production",
		PATH: process.env.PATH!,
		PHONE_OTP_DRIVER: "whatsapp",
		PORT: String(port),
		S3_ACCESS_KEY_ID: "test",
		S3_BUCKET: "media",
		S3_ENDPOINT: storage.url,
		S3_SECRET_ACCESS_KEY: "test",
		SIMPAY_API_URL: simpay.url,
		SIMPAY_CREDENTIALS_ENCRYPTION_KEY: "a".repeat(64),
		SIMPAY_PROVISIONING_TOKEN: "test-provisioning-token",
		STATIC_DIR: join(cwd, "static"),
		STORAGE_DRIVER: "s3",
		TEST_OUTSIDE_URL: outside.url,
		WAHA_API_KEY: "test",
		WAHA_BASE_URL: waha.url,
		WHATSAPP_DRIVER: "waha",
		...variables,
	};
	try {
		assertLocalServices(env);
	} catch (error) {
		stopFakes();
		throw error;
	}
	const preload = resolve(import.meta.dir, "outside.ts");
	const child = Bun.spawn([process.execPath, "--no-env-file", "--preload", preload, bundle], {
		cwd,
		env,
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
		stopFakes();
		throw new Error(`${error instanceof Error ? error.message : error}\n${log.slice(-4_000)}`);
	}
	let client = 0;
	return {
		/** Each call comes from another address unless it names one, so scenarios do not share a rate limit. */
		fetch: (path: string, init: RequestInit = {}) => {
			const headers = new Headers(init.headers);
			if (!headers.has("x-forwarded-for"))
				headers.set("x-forwarded-for", `10.0.${client >> 8}.${++client & 255}`);
			if (typeof init.body === "string" && !headers.has("content-type"))
				headers.set("content-type", "application/json");
			return fetch(`${url}${path}`, { redirect: "manual", ...init, headers });
		},
		log: () => log,
		mail,
		outside,
		simpay,
		stop: async () => {
			child.kill();
			await child.exited;
			stopFakes();
		},
		storage,
		waha,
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
