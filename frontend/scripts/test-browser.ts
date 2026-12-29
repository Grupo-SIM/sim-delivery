/**
 * Builds the web image content and runs the browser scenarios against it.
 *
 * Usage: bun run test:browser [--no-build | --build-only] [playwright arguments]
 *
 *   bun run test:browser                      build and run everything
 *   bun run test:browser --no-build coupons   run the specs named "coupons" against the last build
 *
 * Several runs can happen at the same time: each build goes to its own folder and becomes the last one only when it is
 * complete, and each run keeps its own results. Inside frontend/ the script skips Turbo, which would regenerate the SDK
 * under the other runs. PLAYWRIGHT_DIST builds to, or reads from, one fixed folder instead (CI).
 *
 * The company variables are set but empty: a local .env would otherwise bake one company into the build and hide
 * the failures of the shared image.
 */
import { existsSync } from "node:fs";
import { mkdir, readdir, realpath, rename, rm, stat, symlink } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const env = {
	...process.env,
	COMPANY_SLUG: "",
	VITE_API_URL: "",
	VITE_APP_URL: "",
	VITE_CDN_URL: "",
	VITE_COMPANY_SLUG: "",
};
const runId = `${Date.now()}-${process.pid}`;
const builds = join(root, "build/browser");
const current = join(builds, "current");
const results = join(root, "test-results", runId);
const fixed = process.env.PLAYWRIGHT_DIST && resolve(root, process.env.PLAYWRIGHT_DIST);

async function run(command: string[], extra: Record<string, string> = {}) {
	const child = Bun.spawn(command, {
		cwd: root,
		env: { ...env, ...extra },
		stderr: "inherit",
		stdout: "inherit",
	});
	return child.exited;
}

/** Other runs may still be reading a recent build. */
async function removeOldBuilds() {
	const kept = basename(await realpath(current));
	for (const name of await readdir(builds)) {
		if (name === "current" || name === kept) continue;
		const folder = join(builds, name);
		const { mtimeMs } = await stat(folder);
		if (Date.now() - mtimeMs > 3 * 60 * 60 * 1000) await rm(folder, { force: true, recursive: true });
	}
}

async function build() {
	const folder = fixed || join(builds, runId);
	const code = await run(["bun", "run", "build", "--outDir", folder, "--emptyOutDir"], {
		NODE_ENV: "production",
	});
	if (code) process.exit(code);
	if (fixed) return folder;
	const link = join(builds, `${runId}.link`);
	await symlink(runId, link);
	await rename(link, current);
	await removeOldBuilds();
	return folder;
}

const args = process.argv.slice(2);
const own = new Set(["--build-only", "--no-build"]);
const flags = new Set(args.filter(arg => own.has(arg)));

await mkdir(builds, { recursive: true });
let dist = fixed || current;
if (!flags.has("--no-build")) dist = await build();
else if (!existsSync(dist)) throw new Error("No build yet: run once without --no-build.");
if (flags.has("--build-only")) process.exit(0);

const code = await run(["bunx", "--no-install", "playwright", "test", ...args.filter(arg => !own.has(arg))], {
	PLAYWRIGHT_DIST: await realpath(dist),
	PLAYWRIGHT_RESULTS: results,
});
if (!code) await rm(results, { force: true, recursive: true });
process.exit(code);
