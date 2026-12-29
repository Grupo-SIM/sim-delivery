/**
 * Requires 100% of the lines and functions of every backend use case.
 *
 *   bun run test:coverage [module...] [--prune]
 *
 * Runs the unit and integration suites (only those of the given modules, when any), joins their coverage and compares
 * it with the use cases found on disk, so a file no test loads is reported too. `backend/tests/coverage-pending.json`
 * lists the known gaps; it can only shrink, and `--prune` removes what is complete now.
 */
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
	judge,
	mergeCoverage,
	type Pending,
	parseLcov,
	prune,
	withoutImplicitConstructors,
} from "./testing/coverage";
import { testEnvironment } from "./testing/environment";
import { prepareBackend } from "./testing/prepare";
import { reportProblem } from "./testing/suites";

const root = resolve(import.meta.dir, "..");
const backend = join(root, "backend");
const pendingPath = join(backend, "tests/coverage-pending.json");
/** Use cases that live outside a `useCases` folder. */
const EXTRA = [
	"inventory/lifecycle.ts",
	"inventory/service.ts",
	"withdrawals/reconcile-payments.ts",
	"withdrawals/service.ts",
];
const version = Bun.version.split(".").slice(0, 2).join(".");

const { positionals: modules, values } = parseArgs({
	allowPositionals: true,
	args: process.argv.slice(2),
	options: { prune: { default: false, type: "boolean" } },
});
const available = await readdir(join(backend, "src/modules"));
const invalid = modules.filter(module => !available.includes(module));
if (invalid.length)
	throw new Error(`Unknown module: ${invalid.join(", ")}. Use one of: ${available.join(", ")}`);

const scan = (pattern: string, cwd: string) => Array.fromAsync(new Bun.Glob(pattern).scan({ cwd }));
const useCases = [
	...(await scan("*/useCases/**/*.ts", join(backend, "src/modules"))).filter(
		file => !/(?:^|\/)index\.ts$|\.test\.ts$/.test(file),
	),
	...EXTRA,
]
	.map(file => `backend/src/modules/${file}`)
	.sort();

async function run(args: string[], env: Record<string, string | undefined>, cwd: string) {
	const child = Bun.spawn(args, { cwd, env, stderr: "pipe", stdout: "pipe" });
	const [out, err, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	return { code, output: `${out}${err}`.trim() };
}

const temporary = await mkdtemp(join(tmpdir(), "coverage-"));
try {
	// The preload gives unit tests an address where no database listens.
	const { TEMPLATE_DISPOSABLE_TEST_RUN: _, ...env } = testEnvironment("", "");
	await prepareBackend(
		env,
		async (...input) => {
			const { code, output } = await run(...input);
			if (code) throw new Error(output);
		},
		{ needsBundle: false },
	);

	const integration = async () => {
		const suites = await scan("*.integration.test.ts", join(backend, "tests/use-cases")).catch(() => []);
		const filters = modules
			.map(module => `use-cases/${module}`)
			.filter(filter => suites.some(suite => `use-cases/${suite}`.startsWith(filter)));
		if (modules.length && !filters.length) return;
		const { code, output } = await run(
			[
				"bun",
				"scripts/test-runner.ts",
				"backend",
				"integration",
				...filters,
				`--coverage=${temporary}`,
			],
			process.env,
			root,
		);
		console.log(output);
		if (code) throw new Error("The integration tests failed.");
	};
	const unit = async () => {
		const paths = modules.length ? modules.map(module => `./src/modules/${module}`) : ["./src"];
		const hasTests = await Promise.all(
			paths.map(async path => (await scan("**/*.test.ts", join(backend, path))).length),
		);
		const selected = paths.filter((_, index) => hasTests[index]);
		if (!selected.length) return;
		const report = join(temporary, "unit.xml");
		const { code, output } = await run(
			[
				...[
					"bun",
					"--no-env-file",
					"test",
					...selected,
					"--reporter=junit",
					`--reporter-outfile=${report}`,
				],
				...["--coverage", "--coverage-reporter=lcov", `--coverage-dir=${join(temporary, "unit")}`],
			],
			env,
			backend,
		);
		const problem = code ? `exit code ${code}` : reportProblem(await Bun.file(report).text());
		if (problem) throw new Error(`${output}\nThe unit tests failed: ${problem}.`);
		console.log(output.split("\n").slice(-6).join("\n"));
	};
	const results = await Promise.allSettled([integration(), unit()]);
	const failed = results.flatMap(result =>
		result.status === "rejected" ? [result.reason.message as string] : [],
	);
	if (failed.length) throw new Error(failed.join("\n\n"));

	const reports = await scan("**/lcov.info", temporary);
	const coverage = mergeCoverage(
		await Promise.all(
			reports.map(async report =>
				parseLcov(await Bun.file(join(temporary, report)).text(), path =>
					relative(root, resolve(backend, path)),
				),
			),
		),
	);
	if (Bun.semver.satisfies(Bun.version, "<1.4.0"))
		for (const file of useCases) {
			const measured = coverage.get(file);
			if (measured)
				coverage.set(
					file,
					withoutImplicitConstructors(measured, await Bun.file(join(root, file)).text()),
				);
		}
	const pendingFile = Bun.file(pendingPath);
	const pending: Pending = (await pendingFile.exists()) ? await pendingFile.json() : {};
	const inModules = (file: string) =>
		modules.some(module => file.startsWith(`backend/src/modules/${module}/`));
	const verdict = judge(useCases, coverage, pending, version, {
		selected: modules.length ? inModules : undefined,
	});

	const total = useCases.filter(file => !modules.length || inModules(file)).length;
	const open = verdict.pending.length + verdict.incomplete.length;
	console.log(
		`\nUse cases with every line and function tested (Bun ${Bun.version}): ${total - open} of ${total}`,
	);
	const list = (title: string, lines: string[]) =>
		lines.length && console.log(`\n${title}\n  ${lines.join("\n  ")}`);
	list(
		"Pending:",
		verdict.pending.map(({ file, gap }) => `${file}: ${gap}`),
	);
	list(
		"Incomplete:",
		verdict.incomplete.map(({ file, gap }) => `${file}: ${gap}`),
	);
	list("In the pending list, but not a use case:", verdict.unknown);
	if (values.prune) {
		await Bun.write(pendingPath, `${JSON.stringify(prune(pending, verdict, version), null, "\t")}\n`);
		list("Removed from the pending list:", verdict.completed);
	} else list("Complete, remove from the pending list with --prune:", verdict.completed);
	if (verdict.incomplete.length || (!values.prune && (verdict.unknown.length || verdict.completed.length)))
		process.exitCode = 1;
} catch (error) {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
} finally {
	await rm(temporary, { force: true, recursive: true });
}
