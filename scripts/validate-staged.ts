// Pre-commit type-check for staged workspaces. Runs `turbo run check-types --filter <pkg>` WITHOUT `--only`, so each
// package's dependencies (`^export`, `generate`) run first and the checked code sees the freshly generated SDK. Using
// `--only` type-checked against stale generated files and let errors through that the Docker/CI build then caught.
const staged = Bun.spawnSync(["git", "diff", "--cached", "--name-only", "-z"]);
if (staged.exitCode !== 0) process.exit(staged.exitCode);
const paths = staged.stdout.toString().split("\0").filter(Boolean);

const sql = paths.some(path => path.startsWith("packages/sql/"));
const backend = sql || paths.some(path => path.startsWith("backend/"));
// The frontend SDK is generated from the backend OpenAPI spec, so backend or sql changes can break it.
const frontend = backend || paths.some(path => path.startsWith("frontend/"));

const packages = [...(sql ? ["sql"] : []), ...(backend ? ["backend"] : []), ...(frontend ? ["frontend"] : [])];

if (packages.length) {
	const check = Bun.spawnSync(
		["bun", "x", "--no-install", "turbo", "run", "check-types", ...packages.flatMap(name => ["--filter", name])],
		{ stderr: "inherit", stdout: "inherit" },
	);
	if (check.exitCode !== 0) process.exit(check.exitCode);
}
