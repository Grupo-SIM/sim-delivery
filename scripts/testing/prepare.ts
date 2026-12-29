import { cp, mkdir, readdir, rename, rm, stat, utimes } from "node:fs/promises";
import { join, resolve } from "node:path";
import { withLock } from "./workspace-lock";

const root = resolve(import.meta.dir, "../..");
const sql = join(root, "packages/sql");
const backend = join(root, "backend");
/** Inside `node_modules`: ignored by Git, and the bundle still resolves its external packages from here. */
const cache = join(backend, "node_modules/.cache/test-runner");
const injected = ["shared/infra/branding.ts", "shared/infra/deployment-defaults.ts"].map(path =>
	join(backend, "src", path),
);
const DAY = 24 * 60 * 60_000;

type Environment = Record<string, string | undefined>;
type Run = (args: string[], env: Environment, cwd: string) => Promise<unknown>;

/** Content hash of files and directories; a missing one hashes differently from an empty one. */
export async function fingerprint(paths: string[], ignored: (path: string) => boolean = () => false) {
	const hash = new Bun.CryptoHasher("sha1");
	hash.update(Bun.version);
	for (const path of paths) {
		const info = await stat(path).catch(() => undefined);
		const files = info?.isDirectory()
			? (await Array.fromAsync(new Bun.Glob("**/*").scan({ absolute: true, cwd: path }))).sort()
			: [path];
		for (const file of files.filter(each => !ignored(each))) {
			hash.update(`\0${file}\0`);
			hash.update(info ? await Bun.file(file).bytes() : "missing");
		}
	}
	return hash.digest("hex");
}

/** Skips `action` while neither its inputs nor what it wrote changed since the last run. */
async function step(name: string, inputs: string, outputs: string[], action: () => Promise<unknown>) {
	const stamp = Bun.file(join(cache, `${name}.stamp`));
	const current = async () => `${inputs} ${await fingerprint(outputs)}`;
	if ((await stamp.exists()) && (await stamp.text()) === (await current())) return;
	await action();
	await Bun.write(stamp, await current());
}

async function bundle(env: Environment, run: Run, inputs: string) {
	const directory = join(cache, "bundles", inputs);
	const entry = join(directory, "main.js");
	if (await Bun.file(entry).exists()) {
		await utimes(directory, new Date(), new Date());
		return entry;
	}
	await run(["bun", "run", "build"], { ...env, NODE_ENV: "production" }, backend);
	const partial = `${directory}.partial`;
	await rm(partial, { force: true, recursive: true });
	await cp(join(backend, "dist"), partial, { recursive: true });
	await rename(partial, directory);
	// Another run may still use a recent bundle.
	for (const name of await readdir(join(cache, "bundles"))) {
		const old = join(cache, "bundles", name);
		if ((await stat(old)).mtimeMs < Date.now() - DAY) await rm(old, { force: true, recursive: true });
	}
	return entry;
}

/**
 * Generates what the tests import, always without a company. Safe to call from several processes: one at a time
 * writes, and nothing is rewritten under a running suite unless its source changed.
 */
export async function prepareBackend(env: Environment, run: Run, { needsBundle }: { needsBundle: boolean }) {
	await mkdir(join(cache, "bundles"), { recursive: true });
	return withLock(join(cache, "lock"), async () => {
		const schema = await fingerprint([
			join(sql, "src/models"),
			join(sql, "prisma.config.ts"),
			join(root, "bun.lock"),
		]);
		await step("schema", schema, [join(sql, "out")], () => run(["bun", "run", "export"], env, sql));
		const scripts = await fingerprint([
			join(backend, "scripts/inject.ts"),
			join(backend, "src/shared/email-branding.ts"),
		]);
		await step("inject", scripts, injected, () => run(["bun", "run", "inject"], env, backend));
		if (!needsBundle) return undefined;
		const source = await fingerprint(
			[
				join(backend, "src"),
				join(backend, "scripts/build.ts"),
				join(backend, "package.json"),
				join(sql, "src"),
			],
			path => path.endsWith(".test.ts") || injected.includes(path),
		);
		return bundle(env, run, new Bun.CryptoHasher("sha1").update(schema + scripts + source).digest("hex"));
	});
}
