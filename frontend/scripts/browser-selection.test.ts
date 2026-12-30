import { expect, test } from "bun:test";
import { join } from "node:path";
import { choosesTests } from "./browser-selection";

test("a spec or a filter is a choice; other options and their values are not", () => {
	for (const args of [["home"], ["home:12"], ["-g", "sign-in"], ["--grep=sign-in"], ["--last-failed"]])
		expect(choosesTests(args)).toBe(true);
	for (const args of [[], ["--project", "desktop"], ["--shard=1/2"], ["--reporter", "line", "--headed"]])
		expect(choosesTests(args)).toBe(false);
});

test("outside CI a run without a choice stops before building", () => {
	const { exitCode, stderr } = Bun.spawnSync([process.execPath, "scripts/test-browser.ts"], {
		cwd: join(import.meta.dir, ".."),
		env: { ...process.env, CI: "" },
	});
	expect(exitCode).toBe(2);
	expect(stderr.toString()).toContain("Name the specs");
});
