import { afterAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildInputs } from "./browser-build";

const root = await mkdtemp(join(tmpdir(), "browser-build-"));
afterAll(() => rm(root, { force: true, recursive: true }));

test("a build is used again until something it is made from changes", async () => {
	const inputs = (env = {}) => buildInputs(env, root, ["src", ".env"]);
	await Bun.write(join(root, "src/app.ts"), "1");
	const before = await inputs();
	await Bun.write(join(root, "src/routeTree.gen.ts"), "generated");
	await Bun.write(join(root, "src/dist/out.ts"), "generated");
	expect(await inputs({ HOME: "/elsewhere" })).toBe(before);

	expect(await inputs({ VARIANT: "acme" })).not.toBe(before);
	expect(await inputs({ VITE_API_URL: "https://api.test" })).not.toBe(before);
	expect(await inputs({ APP_VERSION: "2.0.0" })).not.toBe(before);
	await Bun.write(join(root, ".env"), "VITE_API_URL=a");
	const withEnv = await inputs();
	expect(withEnv).not.toBe(before);
	await Bun.write(join(root, "src/app.ts"), "2");
	expect(await inputs()).not.toBe(withEnv);
	await Bun.write(join(root, "src/new.ts"), "");
	const added = await inputs();
	await rm(join(root, "src/new.ts"));
	expect(await inputs()).not.toBe(added);
});
