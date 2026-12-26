// Pre-commit type-check for staged workspaces. Runs `turbo run check-types --filter <pkg>` WITHOUT `--only`, so each
// package's dependencies (`^export`, `generate`) run first and the checked code sees the freshly generated SDK. Using
// `--only` type-checked against stale generated files and let errors through that the Docker/CI build then caught.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseEnv } from "node:util";

/** Linked worktrees have no `.env`, which `inject` and `export` need: reuse the main checkout's values. */
async function mainCheckoutEnv(): Promise<Record<string, string | undefined>> {
	const common = Bun.spawnSync(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"]);
	const main = dirname(common.stdout.toString().trim());
	const env: Record<string, string | undefined> = {};
	for (const workspace of ["backend", "frontend", "packages/sql"]) {
		const file = join(main, workspace, ".env");
		if (existsSync(join(workspace, ".env")) || !existsSync(file)) continue;
		for (const [key, value] of Object.entries(parseEnv(await Bun.file(file).text()))) env[key] ??= value;
	}
	return env;
}

const staged = Bun.spawnSync(["git", "diff", "--cached", "--name-only", "-z"]);
if (staged.exitCode !== 0) process.exit(staged.exitCode);
const paths = staged.stdout.toString().split("\0").filter(Boolean);

const sql = paths.some(path => path.startsWith("packages/sql/"));
const backend = sql || paths.some(path => path.startsWith("backend/"));
// The frontend SDK is generated from the backend OpenAPI spec, so backend or sql changes can break it.
const frontend = backend || paths.some(path => path.startsWith("frontend/"));

const packages = [
	...(sql ? ["sql"] : []),
	...(backend ? ["backend"] : []),
	...(frontend ? ["frontend"] : []),
];

if (packages.length) {
	const check = Bun.spawnSync(
		[
			"bun",
			"x",
			"--no-install",
			"turbo",
			"run",
			"check-types",
			"--env-mode=loose",
			...packages.flatMap(name => ["--filter", name]),
		],
		{
			env: { ...(await mainCheckoutEnv()), ...process.env, INJECT_TYPES_ONLY: "true" },
			stderr: "inherit",
			stdout: "inherit",
		},
	);
	if (check.exitCode !== 0) process.exit(check.exitCode);
}
