import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

interface Job {
	if?: string;
	needs?: string | string[];
	steps?: { id?: string; run?: string }[];
}

const root = resolve(import.meta.dir, "../..");
const { jobs } = Bun.YAML.parse(await Bun.file(`${root}/.github/workflows/cd.yml`).text()) as {
	jobs: Record<string, Job>;
};
const folders: string[] = [];
afterEach(() => {
	for (const folder of folders.splice(0)) rmSync(folder, { force: true, recursive: true });
});

/** Runs the step that decides, as run 10, with a `gh` that lists `runs` and reports every run as stopped. */
function decide(
	env: Record<string, string>,
	runs: { id: number; run_number: number; status: string }[] = [],
) {
	const folder = mkdtempSync(join(tmpdir(), "skip-tests-"));
	folders.push(folder);
	const file = (name: string) => join(folder, name);
	writeFileSync(
		file("gh"),
		`#!/usr/bin/env bash
for arg; do
	case "$arg" in repos/*) path=$arg ;; esac
	[ "$previous" = "--jq" ] && filter=$arg
	previous=$arg
done
case "$path" in
	*/cancel) echo "$path" >> "$CANCELLED" ;;
	*/cd.yml/runs\\?*) jq -r "$filter" <<< "$RUNS" ;;
	*) jq -r "$filter" <<< '{"status":"completed"}' ;;
esac
`,
	);
	chmodSync(file("gh"), 0o755);
	const script = jobs.detect?.steps?.find(({ id }) => id === "tests")?.run;
	if (!script) throw new Error("cd.yml no longer decides whether to wait for the tests");
	const result = Bun.spawnSync(["bash", "-e", "-c", script], {
		env: {
			CANCELLED: file("cancelled"),
			COMMIT_MESSAGE: "",
			GITHUB_OUTPUT: file("output"),
			GITHUB_REF_NAME: "main",
			GITHUB_REPOSITORY: "example/app",
			GITHUB_RUN_NUMBER: "10",
			GITHUB_SHA: "abc",
			PATH: `${folder}:${process.env.PATH}`,
			REQUESTED_VARIANTS: "",
			RUNS: JSON.stringify({ workflow_runs: runs }),
			SKIP_TESTS: "",
			...env,
		},
		stderr: "pipe",
		stdout: "pipe",
	});
	if (result.exitCode !== 0) throw new Error(`${result.stdout}${result.stderr}`);
	const read = (name: string) =>
		existsSync(file(name)) ? readFileSync(file(name), "utf8").trim().split("\n") : [];
	return { cancelled: read("cancelled"), output: read("output") };
}

test("only the commit subject or the input skips the wait for the tests", () => {
	expect(decide({ COMMIT_MESSAGE: "fix: x [skip tests]\n\nDetails" }).output).toEqual(["skip=true"]);
	expect(decide({ SKIP_TESTS: "true" }).output).toEqual(["skip=true"]);
	expect(decide({ COMMIT_MESSAGE: "docs: x\n\nExplain [skip tests]", SKIP_TESTS: "false" }).output).toEqual(
		[],
	);
});

test("a hotfix cancels the older runs still in progress and publishes every service", () => {
	const runs = [
		{ id: 1, run_number: 11, status: "in_progress" },
		{ id: 2, run_number: 10, status: "in_progress" },
		{ id: 3, run_number: 9, status: "in_progress" },
		{ id: 4, run_number: 8, status: "completed" },
	];
	expect(decide({ SKIP_TESTS: "true" }, runs)).toEqual({
		cancelled: ["repos/example/app/actions/runs/3/cancel"],
		output: ["skip=true", "all=true"],
	});
	expect(decide({}, runs)).toEqual({ cancelled: [], output: [] });
	expect(decide({ REQUESTED_VARIANTS: "acme", SKIP_TESTS: "true" }, runs).cancelled).toEqual([]);
});

/** Evaluates a job condition, whose operators are the same in JavaScript, for a run that affected everything. */
function runs(job: string, { checks, skip }: { checks: string; skip: string }) {
	const condition = (jobs[job]?.if ?? "")
		.replace(/^\$\{\{|\}\}$/g, "")
		.replaceAll("outputs.skip-tests", 'outputs["skip-tests"]');
	const success = { result: "success" };
	const needs = {
		checks: { result: checks },
		desktop: success,
		detect: { ...success, outputs: { "skip-tests": skip, tasks: '{"build":["backend","frontend"]}' } },
		version: success,
	};
	const evaluate = new Function("needs", "cancelled", "contains", "fromJSON", `return ${condition}`);
	return evaluate(
		needs,
		() => false,
		(list: string[], item: string) => list.includes(item),
		JSON.parse,
	);
}

const publishers = Object.keys(jobs).filter(name => [jobs[name]?.needs ?? []].flat().includes("checks"));

test("publishing waits for the tests unless they are skipped, and a failure always blocks it", () => {
	expect(publishers.sort()).toEqual(["desktop", "ghcr-backend", "ghcr-frontend"]);
	for (const job of publishers) {
		expect(jobs[job]?.if).toContain("!cancelled()");
		expect(runs(job, { checks: "success", skip: "" })).toBe(true);
		expect(runs(job, { checks: "skipped", skip: "true" })).toBe(true);
		expect(runs(job, { checks: "skipped", skip: "" })).toBe(false);
		for (const skip of ["", "true"]) expect(runs(job, { checks: "failure", skip })).toBe(false);
	}
	// Runs after a skipped ancestor too, or the published version would not be recorded.
	expect(jobs.bump?.if).toContain("!cancelled()");
});

test("the tests of a hotfix still run, without anything waiting for them", () => {
	for (const skip of ["", "true"]) {
		expect(runs("checks", { checks: "", skip })).toBe(skip === "");
		expect(runs("late-checks", { checks: "", skip })).toBe(skip === "true");
	}
	for (const job of Object.values(jobs)) expect([job.needs ?? []].flat()).not.toContain("late-checks");
});
