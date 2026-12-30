/** Decides when the build the browser scenarios run on can be used again. */
import { join, resolve } from "node:path";
import { fingerprint } from "../../scripts/testing/prepare";

const repository = resolve(import.meta.dir, "../..");

/** Everything the build is made from: the app, its configuration and the generated API client. */
const INPUTS = [
	...["bun.lock", "package.json", "tsconfig.json"],
	...[
		"frontend/index.html",
		"frontend/kubb.config.ts",
		"frontend/package.json",
		"frontend/postcss.config.mjs",
	],
	...["frontend/public", "frontend/src", "frontend/tsconfig.json", "frontend/tsconfig.node.json"],
	...["frontend/vite.config.ts", "frontend/scripts/build.ts"],
	// Vite reads them by itself.
	...["", ".local", ".production", ".production.local"].map(suffix => `frontend/.env${suffix}`),
];
/** Written by the build itself or by tools, from the inputs above. */
const GENERATED = /\/(?:node_modules|out|dist|build|test-results|\.turbo|\.cache)\/|\.gen\.ts$/;

/** Changes when a new build could differ. `env` counts too: the brand and the VITE_ values end up in the files. */
export async function buildInputs(
	env: Record<string, string | undefined> = process.env,
	root = repository,
	inputs = INPUTS,
) {
	const files = await fingerprint(
		inputs.map(path => join(root, path)),
		path => GENERATED.test(path.slice(root.length)),
	);
	const names = Object.keys(env).filter(name =>
		/^(?:APP_VERSION|COMPANY_SLUG|NODE_ENV|TAURI_|VARIANT$|VITE_)/.test(name),
	);
	// Hashed: an address may hold a password.
	const values = JSON.stringify(names.toSorted().map(name => [name, env[name]]));
	return `${files} ${new Bun.CryptoHasher("sha256").update(values).digest("hex")}`;
}
