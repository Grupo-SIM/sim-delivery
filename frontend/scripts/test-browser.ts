/**
 * Builds the web image content and runs the browser scenarios against it.
 *
 * Usage: bun run test:browser <spec name... | --all> [--no-build | --build-only] [playwright arguments]
 *
 *   bun run test:browser coupons            build if anything changed and run the specs named "coupons"
 *   bun run test:browser --all              build if anything changed and run everything
 *   bun run test:browser --no-build coupons run the specs named "coupons" against the last build
 *   bun run test:browser --build-only       only build (CI, before the shards)
 *
 * Outside CI nothing runs without a choice: the whole suite holds the browser of the machine for long, and CI runs it
 * before any production release.
 *
 * Several runs can happen at the same time: each build goes to its own folder and becomes the last one only when it is
 * complete, and each run keeps its own results. Inside frontend/ the script skips Turbo, which would regenerate the SDK
 * under the other runs. PLAYWRIGHT_DIST builds to, or reads from, one fixed folder instead (CI).
 *
 * The build waits for the heavy pool of the machine (scripts/machine-budget.ts) and Playwright for its browser pool
 * (scripts/browser-budget.ts), one after the other: the browser slot is held only while the browser runs. The last
 * build is used again while nothing it is made from changes.
 *
 * The company variables are set but empty: a local .env would otherwise bake one company into the build and hide
 * the failures of the shared image.
 */
import { existsSync } from "node:fs";
import { mkdir, readdir, realpath, rename, rm, stat, symlink } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { buildInputs } from "./browser-build";
import { choosesTests } from "./browser-selection";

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

/** Heavy work waits for its turn on a shared machine (scripts/machine-budget.ts). */
const budgeted = (...command: string[]) => ["bun", "../scripts/machine-budget.ts", ...command];

/** Beside each build: what it was made from. */
const inputsOf = (folder: string) => `${folder}.inputs`;

/** The last build, when nothing it was made from changed since. */
async function reusableBuild(inputs: string) {
	if (fixed || !existsSync(current)) return;
	const folder = await realpath(current);
	const file = Bun.file(inputsOf(folder));
	return (await file.exists()) && (await file.text()) === inputs ? folder : undefined;
}

/** Other runs may still be reading a recent build. */
async function removeOldBuilds() {
	const kept = basename(await realpath(current));
	for (const name of await readdir(builds)) {
		if (name === "current" || name.startsWith(kept)) continue;
		const folder = join(builds, name);
		const { mtimeMs } = await stat(folder);
		if (Date.now() - mtimeMs > 3 * 60 * 60 * 1000) await rm(folder, { force: true, recursive: true });
	}
}

async function build() {
	// Read before building, so a change made meanwhile asks for another build.
	const inputs = await buildInputs({ ...env, NODE_ENV: "production" });
	const last = await reusableBuild(inputs);
	if (last) {
		console.log("Nothing changed since the last build: using it again.");
		return last;
	}
	const folder = fixed || join(builds, runId);
	const code = await run(budgeted("bun", "run", "build", "--outDir", folder, "--emptyOutDir"), {
		NODE_ENV: "production",
	});
	if (code) process.exit(code);
	if (fixed) return folder;
	await Bun.write(inputsOf(folder), inputs);
	const link = join(builds, `${runId}.link`);
	await symlink(runId, link);
	await rename(link, current);
	await removeOldBuilds();
	return folder;
}

const args = process.argv.slice(2);
const own = new Set(["--all", "--build-only", "--no-build"]);
const flags = new Set(args.filter(arg => own.has(arg)));
const passed = args.filter(arg => !own.has(arg));
const runs = !flags.has("--build-only");

if (runs && !process.env.CI && !flags.has("--all") && !choosesTests(passed)) {
	console.error(
		"Name the specs to run, for example `bun run test:browser coupons`. CI runs all of them; use --all to do it here.",
	);
	process.exit(2);
}

await mkdir(builds, { recursive: true });
let dist = fixed || current;
if (!flags.has("--no-build")) dist = await build();
else if (!existsSync(dist)) throw new Error("No build yet: run once without --no-build.");
if (flags.has("--build-only")) process.exit(0);

const code = await run(
	["bun", "../scripts/browser-budget.ts", "bunx", "--no-install", "playwright", "test", ...passed],
	{
		PLAYWRIGHT_DIST: await realpath(dist),
		PLAYWRIGHT_RESULTS: results,
	},
);
if (!code) await rm(results, { force: true, recursive: true });
process.exit(code);
