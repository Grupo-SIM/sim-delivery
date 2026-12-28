/**
 * Records the version a CD run just published (APP_VERSION) in every committed version file, so the repo
 * always shows the last published version. No-op when the files already hold it.
 * Writes `changed=true` to $GITHUB_OUTPUT when it edited anything.
 */

import { appendFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";

const target = process.env.APP_VERSION?.trim();
if (!target || !/^\d+\.\d+\.\d+$/.test(target)) throw new Error("APP_VERSION must be MAJOR.MINOR.PATCH.");

const V = String.raw`\d+\.\d+\.\d+`;
const targets = [
	[
		"frontend/scripts/defaults/tauri.conf.template.json",
		new RegExp(String.raw`("version"\s*:\s*")${V}(")`),
	],
	["frontend/package.json", new RegExp(String.raw`("version"\s*:\s*")${V}(")`)],
	["frontend/src-tauri/Cargo.toml", new RegExp(String.raw`(^version\s*=\s*")${V}(")`, "m")],
	["frontend/src-tauri/Cargo.lock", new RegExp(String.raw`(name = "template"\nversion = ")${V}(")`)],
] as const;

let changed = false;
for (const [file, pattern] of targets) {
	const text = await readFile(file, "utf8");
	if (!pattern.test(text)) throw new Error(`No version found in ${file}.`);
	const next = text.replace(pattern, `$1${target}$2`);
	if (next === text) continue;
	await writeFile(file, next);
	changed = true;
}
console.log(changed ? `Recorded ${target}.` : `Files already hold ${target}.`);
if (changed && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "changed=true\n");
