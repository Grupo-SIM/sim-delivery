/**
 * Picks the version this CD run publishes and writes `version=<x.y.z>` to $GITHUB_OUTPUT.
 *
 * The committed version (frontend/scripts/defaults/tauri.conf.template.json) is the last one published, or a
 * minor/major bump made by hand and not yet released. Every push to main is a production build, and the
 * Tauri updater only offers strictly newer versions, so: if a release `<slug>-v<committed>` already exists
 * the run publishes the next patch, otherwise it publishes the committed version itself.
 *
 * Env: SLUGS (JSON array of company slugs), GH_TOKEN and GITHUB_REPOSITORY (for `gh`).
 */

import { appendFileSync } from "node:fs";
import { readFile } from "node:fs/promises";

const config = JSON.parse(await readFile("frontend/scripts/defaults/tauri.conf.template.json", "utf8")) as {
	version: string;
};
const committed = config.version;
if (!/^\d+\.\d+\.\d+$/.test(committed))
	throw new Error(`Use a literal MAJOR.MINOR.PATCH version, got "${committed}".`);

const slugs = JSON.parse(process.env.SLUGS ?? "[]") as string[];

async function released(tag: string) {
	const proc = Bun.spawn(["gh", "api", `repos/${process.env.GITHUB_REPOSITORY}/releases/tags/${tag}`], {
		stderr: "pipe",
		stdout: "ignore",
	});
	const [code, stderr] = [await proc.exited, await new Response(proc.stderr).text()];
	if (code === 0) return true;
	if (/HTTP 404|Not Found/i.test(stderr)) return false;
	throw new Error(`Could not query release ${tag}: ${stderr}`);
}

const taken = (await Promise.all(slugs.map(slug => released(`${slug}-v${committed}`)))).some(Boolean);
const [major, minor, patch] = committed.split(".").map(Number);
const version = taken ? `${major}.${minor}.${patch + 1}` : committed;
console.log(
	`Committed ${committed}${taken ? " is already released" : " is unreleased"}: publishing ${version}.`,
);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`);
