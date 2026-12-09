/**
 * After a desktop release, moves the committed app version to the next patch.
 *
 * The committed version is always the UPCOMING release: CD builds it, and once every build succeeded this
 * script advances it so the next build is strictly newer (the Tauri updater only offers newer versions).
 * Writes `version=<next>` to $GITHUB_OUTPUT. No-op unless the files still hold RELEASED_VERSION, so re-runs
 * and manual minor/major bumps are safe.
 */

import { appendFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";

const released = process.env.RELEASED_VERSION?.trim();
if (!released || !/^\d+\.\d+\.\d+$/.test(released)) throw new Error("RELEASED_VERSION must be MAJOR.MINOR.PATCH.");

const [major, minor, patch] = released.split(".").map(Number);
const upcoming = `${major}.${minor}.${patch + 1}`;

const escaped = released.replaceAll(".", "\\.");
const targets = [
	// [file, pattern capturing the prefix, replaced version]
	["frontend/scripts/defaults/tauri.conf.json", new RegExp(`("version"\\s*:\\s*")${escaped}(")`)],
	["frontend/package.json", new RegExp(`("version"\\s*:\\s*")${escaped}(")`)],
	["frontend/src-tauri/Cargo.toml", new RegExp(`(^version\\s*=\\s*")${escaped}(")`, "m")],
	["frontend/src-tauri/Cargo.lock", new RegExp(`(name = "template"\\nversion = ")${escaped}(")`)],
] as const;

const contents = await Promise.all(targets.map(([file]) => readFile(file, "utf8")));
const stale = targets.filter(([, pattern], index) => !pattern.test(contents[index])).map(([file]) => file);
if (stale.length === targets.length) {
	console.log(`::notice::No file holds the released ${released}: nothing to bump.`);
	process.exit(0);
}
if (stale.length) throw new Error(`Versions out of sync, ${released} missing in: ${stale.join(", ")}`);

await Promise.all(
	targets.map(([file, pattern], index) => writeFile(file, contents[index].replace(pattern, `$1${upcoming}$2`))),
);
console.log(`Bumped ${released} -> ${upcoming}.`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${upcoming}\n`);
