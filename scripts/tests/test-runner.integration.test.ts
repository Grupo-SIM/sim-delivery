import { expect, test } from "bun:test";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { assertLocalRequest } from "../../backend/tests/support/network";
import { moduleOf, needsBundle, reportProblem, runPool, selectFiles } from "../testing/suites";
import { withLock } from "../testing/workspace-lock";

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

test("one process at a time holds the lock, and one left by a dead process is taken over", async () => {
	const directory = await mkdtemp(join(tmpdir(), "lock-"));
	const path = join(directory, "lock");
	try {
		const finished = Bun.spawn(["true"]);
		await finished.exited;
		await Bun.write(path, String(finished.pid));
		const events: string[] = [];
		await Promise.all(
			["a", "b"].map(name =>
				withLock(path, async () => {
					events.push(`${name} in`);
					await Bun.sleep(20);
					events.push(`${name} out`);
				}),
			),
		);
		expect(events[1]).toBe(events[0]!.replace("in", "out"));
		expect(await Bun.file(path).exists()).toBe(false);
	} finally {
		await rm(directory, { force: true, recursive: true });
	}
});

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
