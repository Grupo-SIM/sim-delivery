import { resolve } from "node:path";
import { SQL } from "bun";

const root = resolve(import.meta.dir, "..");
const [target = "backend", category = "integration"] = process.argv.slice(2);
if (!["backend", "sql"].includes(target) || !["integration", "e2e"].includes(category))
	throw new Error("Usage: test-runner.ts <backend|sql> <integration|e2e>");
const commands = new Set<ReturnType<typeof Bun.spawn>>();
async function command(args: string[], env: Record<string, string | undefined> = process.env, cwd = root) {
	const child = Bun.spawn(args, { cwd, env, stderr: "pipe", stdout: "pipe", timeout: 120000 });
	commands.add(child);
	const [out, err, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	commands.delete(child);
	if (code) throw new Error(`${args[0]} failed: ${out}${err}`);
	return out.trim();
}
const namespace = `template_test_${crypto.randomUUID().replaceAll("-", "")}`;
const containers: string[] = [];
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** An existing server is used only through a temporary database, and only on this machine: a "dev" URL may be remote. */
function localDevUrl() {
	const value = process.env.DATABASE_DEV_URL?.trim() || process.env.POSTGRES_DEV_URL?.trim();
	if (!value) return undefined;
	if (LOOPBACK.has(new URL(value).hostname)) return value;
	console.warn(
		"The configured development Postgres is not on localhost; using a disposable container instead.",
	);
	return undefined;
}
const postgresDevUrl = localDevUrl();
if (!postgresDevUrl) {
	const context =
		process.env.DOCKER_HOST ||
		(await command(["docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]));
	if (!context.startsWith("unix://")) throw new Error("Only local Unix Docker sockets are allowed.");
}
let externalAdmin: SQL | undefined;
let externalDatabase = "";
let testProcess: ReturnType<typeof Bun.spawn> | undefined;
let interrupted = false;
for (const signal of ["SIGINT", "SIGTERM"] as const)
	process.on(signal, () => {
		interrupted = true;
		testProcess?.kill(signal);
		for (const child of commands) child.kill(signal);
	});
async function service(name: string, image: string, port: number, variables: string[], ready: string[]) {
	if (interrupted) throw new Error("Interrupted");
	await command(["docker", "image", "inspect", image]);
	const container = `${namespace}_${name}`;
	containers.push(container);
	await command([
		"docker",
		"run",
		"--pull=never",
		"-d",
		"--name",
		container,
		"--label",
		`template.test-run=${namespace}`,
		"-p",
		`127.0.0.1::${port}`,
		...variables.flatMap(value => ["-e", value]),
		image,
	]);
	const binding = await command(["docker", "port", container, `${port}/tcp`]);
	if (!/^127\.0\.0\.1:\d+$/.test(binding)) throw new Error("Non-local test binding");
	const deadline = Date.now() + 60000;
	while (true) {
		try {
			await command(["docker", "exec", container, ...ready]);
			break;
		} catch (error) {
			if (interrupted || Date.now() > deadline) {
				console.error(
					await command(["docker", "logs", "--tail", "40", container]).catch(
						() => "No container logs",
					),
				);
				throw error;
			}
			await Bun.sleep(250);
		}
	}
	return binding;
}
try {
	let databaseUrl: string;
	if (postgresDevUrl) {
		const admin = new URL(postgresDevUrl);
		admin.pathname = "/postgres";
		externalAdmin = new SQL(admin.toString());
		externalDatabase = `${namespace}_db`;
		await externalAdmin.unsafe(`CREATE DATABASE "${externalDatabase}"`);
		const external = new URL(postgresDevUrl);
		external.pathname = `/${externalDatabase}`;
		databaseUrl = external.toString();
	} else {
		const pg = await service(
			"postgres",
			"postgres:16",
			5432,
			["POSTGRES_PASSWORD=template", "POSTGRES_DB=template"],
			["pg_isready", "-U", "postgres"],
		);
		databaseUrl = `postgresql://postgres:template@${pg}/template`;
	}
	// Allowlist: the shell and local .env files name a company, its URLs and real credentials, which would both
	// hide the failures of an image built without a company and reach external services.
	const env: Record<string, string | undefined> = {
		BETTER_AUTH_SECRETS: "1:local-disposable-test-secret-with-more-than-32-characters",
		// Set but empty, so the .env Bun loads in each workspace cannot fill them.
		COMPANY_SLUG: "",
		DATABASE_URL: databaseUrl,
		HOME: process.env.HOME,
		META_CAPI_DISPOSABLE_TEST: "1",
		NODE_ENV: "test",
		PATH: process.env.PATH,
		TEMPLATE_DISPOSABLE_TEST_RUN: namespace,
		TMPDIR: process.env.TMPDIR,
		VITE_API_URL: "",
		VITE_APP_URL: "",
		VITE_COMPANY_SLUG: "",
	};
	const sql = resolve(root, "packages/sql");
	// The generated contract is what migrations and tests read; a fresh checkout does not have it.
	await command(["bun", "run", "export"], env, sql);
	if (target === "sql" && category === "integration") {
		// One scenario follows the contract through the exported OpenAPI document and the generated SDK.
		await command(["bun", "run", "export"], env, resolve(root, "backend"));
		await command(["bun", "run", "generate"], env, resolve(root, "frontend"));
	}
	await command(["bun", "run", "migrate:deploy"], env, sql);
	// The scenarios run the same bundle the image ships: production, without a company.
	if (target === "backend")
		await command(["bun", "run", "build"], { ...env, NODE_ENV: "production" }, resolve(root, "backend"));
	const directory = target === "backend" ? "backend/tests" : "packages/sql/tests";
	const paths = await Array.fromAsync(
		new Bun.Glob(`**/*.${category}.test.ts`).scan({ absolute: true, cwd: resolve(root, directory) }),
	);
	if (!paths.length) throw new Error("No tests selected");
	if (interrupted) throw new Error("Interrupted");
	testProcess = Bun.spawn(["bun", "test", ...paths, "--timeout", "60000"], {
		cwd: root,
		env,
		stderr: "inherit",
		stdout: "inherit",
	});
	const timeout = setTimeout(() => testProcess?.kill("SIGTERM"), 180000);
	const result = await testProcess.exited;
	clearTimeout(timeout);
	if (interrupted || result) process.exitCode = result || 1;
} finally {
	if (externalDatabase)
		await externalAdmin
			?.unsafe(`DROP DATABASE IF EXISTS "${externalDatabase}" WITH (FORCE)`)
			.catch(error => {
				console.error(error);
				process.exitCode = 1;
			});
	await externalAdmin?.close().catch(() => undefined);
	for (const name of containers.reverse())
		try {
			await command(["docker", "rm", "-f", "-v", name]);
		} catch (error) {
			console.error(error);
			process.exitCode = 1;
		}
}
