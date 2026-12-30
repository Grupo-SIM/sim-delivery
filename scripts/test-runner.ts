/**
 * Runs the integration suites against a disposable Postgres on this machine.
 *
 *   bun scripts/test-runner.ts <backend|sql> <integration|e2e> [path filter...] [--coverage=<directory>]
 *
 * Every file gets its own process and its own copy of a database migrated once. Several runs may be started at the
 * same time, even in the same checkout. TEST_CONCURRENCY and TEST_FILE_TIMEOUT_MS change the limits.
 *
 * Every route of the API has to be exercised by the suites in `backend/tests/api`; a filtered run checks the modules whose
 * suites all ran (see `scripts/testing/operations.ts`).
 *
 * `--coverage` writes one lcov per file. A use case suite then runs together with the unit tests of its module,
 * because Bun only tells which functions ran inside a single process.
 */
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { SQL } from "bun";
import { requireCi } from "./testing/ci-only";
import { testEnvironment } from "./testing/environment";
import { checkOperations } from "./testing/operations";
import { prepareBackend } from "./testing/prepare";
import {
	moduleOf,
	needsBundle,
	reportProblem,
	runPool,
	SLOW_FILE_SECONDS,
	selectFiles,
} from "./testing/suites";

const root = resolve(import.meta.dir, "..");
const { positionals, values } = parseArgs({
	allowPositionals: true,
	args: process.argv.slice(2),
	options: { coverage: { type: "string" } },
});
const [target = "backend", category = "integration", ...filters] = positionals;
if (!["backend", "sql"].includes(target) || !["integration", "e2e"].includes(category))
	throw new Error(
		"Usage: test-runner.ts <backend|sql> <integration|e2e> [path filter...] [--coverage=<directory>]",
	);
if (category !== "unit") requireCi("Integration and end-to-end tests");
const concurrency =
	Number(process.env.TEST_CONCURRENCY) || Math.max(1, Math.min(4, availableParallelism() >> 1));
const fileTimeout = Number(process.env.TEST_FILE_TIMEOUT_MS) || 180_000;
const coverage = values.coverage && resolve(values.coverage);

const directory = target === "backend" ? "backend/tests" : "packages/sql/tests";
const discovered = await Array.fromAsync(
	new Bun.Glob(`${directory}/**/*.${category}.test.ts`).scan({ cwd: root }),
);
const sizes = new Map(
	await Promise.all(discovered.map(async file => [file, (await stat(join(root, file))).size] as const)),
);
// The largest files first, so none of them is left running alone at the end.
const files = selectFiles(discovered, filters).sort((a, b) => sizes.get(b)! - sizes.get(a)!);

const namespace = `template_test_${crypto.randomUUID().replaceAll("-", "")}`;
const children = new Set<ReturnType<typeof Bun.spawn>>();
let interrupted = false;
/** Each child leads a process group, so the servers a suite started end with it. */
function signal(child: ReturnType<typeof Bun.spawn>, name: NodeJS.Signals) {
	try {
		process.kill(-child.pid, name);
	} catch {
		child.kill(name);
	}
}
for (const name of ["SIGINT", "SIGTERM"] as const)
	process.on(name, () => {
		interrupted = true;
		for (const child of children) signal(child, name);
	});

async function execute(
	args: string[],
	env: Record<string, string | undefined>,
	cwd: string,
	timeout: number,
) {
	const child = Bun.spawn(args, { cwd, detached: true, env, stderr: "pipe", stdout: "pipe" });
	children.add(child);
	let timedOut = false;
	const timer = setTimeout(() => {
		timedOut = true;
		signal(child, "SIGKILL");
	}, timeout);
	const [out, err, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	clearTimeout(timer);
	children.delete(child);
	return { code, output: `${out}${err}`, stdout: out, timedOut };
}
async function command(args: string[], env: Record<string, string | undefined> = process.env, cwd = root) {
	const { code, output, stdout, timedOut } = await execute(args, env, cwd, 120_000);
	if (code) throw new Error(`${args.join(" ")} ${timedOut ? "timed out" : "failed"}: ${output}`);
	return stdout.trim();
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** An existing server is used only through temporary databases, and only on this machine: a "dev" URL may be remote. */
function localDevUrl() {
	const value = process.env.DATABASE_DEV_URL?.trim() || process.env.POSTGRES_DEV_URL?.trim();
	if (!value) return undefined;
	if (LOOPBACK.has(new URL(value).hostname)) return value;
	console.warn(
		"The configured development Postgres is not on localhost; using a disposable container instead.",
	);
	return undefined;
}

let container = "";
/** Address of a disposable Postgres. Durability is off: nothing outlives the run. */
async function startPostgres() {
	const context =
		process.env.DOCKER_HOST ||
		(await command(["docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]));
	if (!context.startsWith("unix://")) throw new Error("Only local Unix Docker sockets are allowed.");
	await command(["docker", "image", "inspect", "postgres:16"]);
	if (interrupted) throw new Error("Interrupted");
	container = `${namespace}_postgres`;
	await command([
		...["docker", "run", "--pull=never", "-d", "--name", container],
		...["--label", `template.test-run=${namespace}`, "-p", "127.0.0.1::5432"],
		...["--tmpfs", "/var/lib/postgresql/data", "-e", "POSTGRES_PASSWORD=template", "postgres:16"],
		...["fsync=off", "synchronous_commit=off", "full_page_writes=off", "max_connections=500"].flatMap(
			setting => ["-c", setting],
		),
	]);
	const binding = await command(["docker", "port", container, "5432/tcp"]);
	if (!/^127\.0\.0\.1:\d+$/.test(binding)) throw new Error("Non-local test binding");
	return `postgresql://postgres:template@${binding}/postgres`;
}

/** Waits over TCP: `pg_isready` inside the container already answers during its first, temporary start. */
async function connect(url: string) {
	const deadline = Date.now() + 60_000;
	while (true) {
		const client = new SQL(url, { max: 4 });
		try {
			await client`SELECT 1`;
			return client;
		} catch (error) {
			await client.close().catch(() => undefined);
			if (interrupted || Date.now() > deadline) throw error;
			await Bun.sleep(100);
		}
	}
}

const temporary = await mkdtemp(join(tmpdir(), "test-runner-"));
const databases = new Set<string>();
let admin: SQL | undefined;
try {
	const devUrl = localDevUrl();
	const server = new URL(devUrl ?? (await startPostgres()));
	server.pathname = "/postgres";
	admin = await connect(server.toString());
	const createDatabase = async (name: string, template?: string) => {
		databases.add(name);
		await admin!.unsafe(`CREATE DATABASE "${name}"${template ? ` TEMPLATE "${template}"` : ""}`);
		const url = new URL(server);
		url.pathname = `/${name}`;
		return url.toString();
	};
	const dropDatabase = async (name: string) => {
		await admin!.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
		databases.delete(name);
	};

	const model = `${namespace}_model`;
	const env = testEnvironment(namespace, await createDatabase(model));
	const bundle = await prepareBackend(env, command, {
		needsBundle: target === "backend" && files.some(needsBundle),
	});
	if (target === "sql" && category === "integration") {
		// One scenario follows the contract through the exported OpenAPI document and the generated SDK.
		await command(["bun", "run", "export"], env, join(root, "backend"));
		await command(["bun", "run", "generate"], env, join(root, "frontend"));
	}
	await command(["bun", "run", "migrate:deploy"], env, join(root, "packages/sql"));

	const operations = join(temporary, "operations");
	const modules = coverage ? await readdir(join(root, "backend/src/modules")) : [];
	const durations: { file: string; seconds: number }[] = [];
	const failures: string[] = [];
	await runPool(files, concurrency, async file => {
		if (interrupted) return;
		const id = Bun.hash(file).toString(36);
		const database = `${namespace}_${id}`;
		const report = join(temporary, `${id}.xml`);
		const module = moduleOf(file, modules);
		const startedAt = performance.now();
		const url = await createDatabase(database, model);
		const { code, output, timedOut } = await execute(
			[
				...["bun", "--no-env-file", "test", join(root, file)],
				...(module ? [join(root, "backend/src/modules", module)] : []),
				...["--timeout", "60000", "--reporter=junit", `--reporter-outfile=${report}`],
				...(coverage
					? ["--coverage", "--coverage-reporter=lcov", `--coverage-dir=${join(coverage, id)}`]
					: []),
			],
			{ ...env, DATABASE_URL: url, TEST_BACKEND_BUNDLE: bundle, TEST_OPERATIONS_DIR: operations },
			join(root, target === "backend" ? "backend" : "packages/sql"),
			fileTimeout,
		);
		await dropDatabase(database);
		const seconds = (performance.now() - startedAt) / 1000;
		durations.push({ file, seconds });
		const problem = timedOut
			? `exceeded ${fileTimeout / 1000} s`
			: code
				? `exit code ${code}`
				: reportProblem(await Bun.file(report).text());
		if (problem) failures.push(`${file}: ${problem}`);
		// Printed at once: suites run in parallel and their lines would mix.
		console.log(`\n${problem ? "✗" : "✓"} ${file} (${seconds.toFixed(1)} s)\n${output.trim()}`);
	});

	console.log("\nSeconds per file:");
	for (const { file, seconds } of durations.sort((a, b) => b.seconds - a.seconds))
		console.log(
			`${seconds.toFixed(1).padStart(7)}  ${file}${seconds > SLOW_FILE_SECONDS ? "  <- slow, split it" : ""}`,
		);
	// A suite that failed never says what it exercised.
	const routes =
		target === "backend" && !failures.length
			? await checkOperations(operations, discovered.toSorted(), files)
			: undefined;
	if (routes?.total)
		console.log(`\nRoutes with a success and a refusal tested: ${routes.complete} of ${routes.total}`);
	failures.push(...(routes?.problems ?? []));
	if (interrupted) process.exitCode = 130;
	else if (failures.length) {
		console.error(`\nFailed:\n${failures.map(failure => `  ${failure}`).join("\n")}`);
		process.exitCode = 1;
	}
} catch (error) {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = interrupted ? 130 : 1;
} finally {
	const cleanup = async (action: () => Promise<unknown>) => {
		try {
			await action();
		} catch (error) {
			console.error(error);
			process.exitCode ||= 1;
		}
	};
	if (!container)
		for (const name of databases)
			await cleanup(() => admin!.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`));
	await admin?.close().catch(() => undefined);
	if (container) await cleanup(() => command(["docker", "rm", "-f", "-v", container]));
	await rm(temporary, { force: true, recursive: true });
}
