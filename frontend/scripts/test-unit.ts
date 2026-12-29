/**
 * Runs each unit test file in a process of its own: `mock.module` and globals such as `localStorage` belong to the
 * whole Bun process, and one file used to break the tests of others depending on the Bun version.
 *
 * Usage: bun run test:unit
 */
import { availableParallelism } from "node:os";

const root = new URL("..", import.meta.url).pathname;
const files = await Array.fromAsync(new Bun.Glob("{src,scripts}/**/*.test.{ts,tsx}").scan({ cwd: root }));
if (!files.length) throw new Error("No tests found");

const pending = files.sort();
const total = pending.length;
let failed = 0;
let passed = 0;

async function worker() {
	for (let file = pending.shift(); file; file = pending.shift()) {
		const child = Bun.spawn([process.execPath, "test", `./${file}`], {
			cwd: root,
			stderr: "pipe",
			stdout: "pipe",
		});
		const [out, err, code] = await Promise.all([
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
			child.exited,
		]);
		passed += Number(/^ *(\d+) pass$/m.exec(err)?.[1] ?? 0);
		if (code) {
			failed++;
			console.error(`${file}\n${out}${err}`);
		}
	}
}

await Promise.all(Array.from({ length: availableParallelism() }, worker));
console.log(`${passed} tests passed; ${failed} of ${total} files failed`);
process.exit(failed ? 1 : 0);
