import { expect, test } from "bun:test";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { assertLocalRequest } from "../../backend/tests/support/network";
import { moduleOf, needsBundle, reportProblem, runPool, selectFiles } from "../testing/suites";

const root = resolve(import.meta.dir, "../..");
const orders = "backend/tests/use-cases/orders.integration.test.ts";
const image = "backend/tests/shared-image.integration.test.ts";

test("filters select by path and refuse one that selects nothing", () => {
	expect(selectFiles([orders, image], [])).toEqual([orders, image]);
	expect(selectFiles([orders, image], ["use-cases/orders"])).toEqual([orders]);
	expect(() => selectFiles([orders, image], ["orders", "oders"])).toThrow("oders");
	expect(() => selectFiles([], [])).toThrow("No tests selected");
});

test("a use case suite runs without the bundle and knows its module", () => {
	const modules = ["orders", "products", "productReviews"];
	expect([needsBundle(orders), needsBundle(image)]).toEqual([false, true]);
	expect(moduleOf(orders, modules)).toBe("orders");
	expect(moduleOf("backend/tests/use-cases/orders-create.integration.test.ts", modules)).toBe("orders");
	expect(moduleOf("backend/tests/use-cases/productReviews.integration.test.ts", modules)).toBe(
		"productReviews",
	);
	expect(moduleOf(image, modules)).toBeUndefined();
});

test("a skipped, todo or empty suite is a failure", () => {
	expect(reportProblem(`<testcase name="a" />`)).toBeUndefined();
	expect(reportProblem(`<testcase name="a"><skipped /></testcase>`)).toContain("skipped");
	expect(reportProblem(`<testcase name="a"><skipped message="TODO" /></testcase>`)).toContain("todo");
	expect(reportProblem("<testsuites />")).toBe("no test ran");
});

test("suites run in parallel up to the limit", async () => {
	let running = 0;
	let peak = 0;
	const done: number[] = [];
	await runPool([1, 2, 3, 4, 5], 2, async item => {
		peak = Math.max(peak, ++running);
		await Bun.sleep(5);
		running--;
		done.push(item);
	});
	expect(peak).toBe(2);
	expect(done.toSorted()).toEqual([1, 2, 3, 4, 5]);
});

test("only this machine is reachable from a test", () => {
	for (const url of ["http://127.0.0.1:1/a", "http://localhost:3000", new Request("http://[::1]:1/")])
		expect(() => assertLocalRequest(url)).not.toThrow();
	for (const url of [
		"https://viacep.com.br/ws/",
		new URL("http://10.0.0.1"),
		new Request("https://waha.test/"),
	])
		expect(() => assertLocalRequest(url)).toThrow("External request refused");
});

test("one process at a time holds the lock, and one killed while holding it leaves it free", async () => {
	const directory = await mkdtemp(join(tmpdir(), "lock-"));
	const path = join(directory, "lock");
	const events = join(directory, "events");
	const holder = (name: string, ms: number) =>
		Bun.spawn(
			[
				process.execPath,
				"-e",
				`import { appendFileSync } from "node:fs";
				import { withLock } from ${JSON.stringify(join(import.meta.dir, "../testing/workspace-lock.ts"))};
				await withLock(${JSON.stringify(path)}, async () => {
					appendFileSync(${JSON.stringify(events)}, "${name} in\\n");
					await Bun.sleep(${ms});
					appendFileSync(${JSON.stringify(events)}, "${name} out\\n");
				});`,
			],
			{ stderr: "inherit" },
		);
	const lines = async () =>
		(await Bun.file(events).exists()) ? (await Bun.file(events).text()).trim().split("\n") : [];
	try {
		const killed = holder("killed", 60_000);
		while ((await lines()).length === 0) await Bun.sleep(10);
		// All of them find the lock taken, and it becomes free for all at the same time.
		const waiting = ["a", "b", "c", "d"].map(name => holder(name, 30));
		await Bun.sleep(300);
		expect(await lines()).toEqual(["killed in"]);
		killed.kill("SIGKILL");
		expect(await Promise.all(waiting.map(child => child.exited))).toEqual([0, 0, 0, 0]);
		const [, ...entries] = await lines();
		expect(entries).toHaveLength(8);
		for (let index = 0; index < entries.length; index += 2)
			expect(entries[index + 1]).toBe(entries[index]!.replace(" in", " out"));
	} finally {
		await rm(directory, { force: true, recursive: true });
	}
}, 30_000);

test.each(["missing-image", "interrupt"])("the runner fails and removes its container: %s", async mode => {
	const directory = await mkdtemp(join(tmpdir(), "runner-"));
	const log = join(directory, "commands.log");
	const commands = async () => ((await Bun.file(log).exists()) ? Bun.file(log).text() : "");
	try {
		await Bun.write(
			join(directory, "docker"),
			`#!/bin/sh
printf '%s\\n' "$*" >> "$FAKE_DOCKER_LOG"
case "$1 $FAKE_DOCKER_MODE" in
 "image missing-image") exit 1 ;;
 "run interrupt") exec sleep 30 ;;
esac
`,
		);
		await chmod(join(directory, "docker"), 0o755);
		const child = Bun.spawn(["bun", "scripts/test-runner.ts", "backend", "integration"], {
			cwd: root,
			env: {
				...process.env,
				CI: "true",
				DATABASE_DEV_URL: "",
				DOCKER_HOST: "unix:///fake.sock",
				FAKE_DOCKER_LOG: log,
				FAKE_DOCKER_MODE: mode,
				PATH: `${directory}:${process.env.PATH}`,
				POSTGRES_DEV_URL: "",
			},
			stderr: "ignore",
			stdout: "ignore",
		});
		if (mode === "interrupt") {
			while (!/^run /m.test(await commands())) await Bun.sleep(20);
			child.kill("SIGTERM");
		}
		expect(await child.exited).toBe(mode === "interrupt" ? 130 : 1);
		if (mode === "interrupt") expect(await commands()).toMatch(/^rm -f -v template_test_\w+_postgres$/m);
		else expect(await commands()).not.toMatch(/^run /m);
	} finally {
		await rm(directory, { force: true, recursive: true });
	}
}, 20_000);

test("suites that need services, and the coverage built on them, refuse to run outside CI", () => {
	for (const command of [
		["scripts/test-runner.ts", "backend", "integration", "api/variants"],
		["scripts/test-runner.ts", "sql", "e2e"],
		["scripts/check-coverage.ts"],
	]) {
		const { exitCode, stderr } = Bun.spawnSync([process.execPath, ...command], {
			cwd: root,
			env: { ...process.env, CI: "" },
		});
		expect(exitCode).not.toBe(0);
		expect(stderr.toString()).toContain("only run in CI");
	}
});
