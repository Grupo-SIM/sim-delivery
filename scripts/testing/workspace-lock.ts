import { mkdir, open, readFile, rm } from "node:fs/promises";
import { dirname } from "node:path";

function isRunning(pid: number) {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

/** Runs `action` while no other process holds `path`. A lock left by a process that died is taken over. */
export async function withLock<T>(path: string, action: () => Promise<T>, timeoutMs = 300_000): Promise<T> {
	await mkdir(dirname(path), { recursive: true });
	const deadline = Date.now() + timeoutMs;
	while (true) {
		try {
			const file = await open(path, "wx");
			await file.writeFile(String(process.pid));
			await file.close();
			break;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		}
		const owner = Number(await readFile(path, "utf8").catch(() => ""));
		// An empty file was just created and still has no owner written.
		if (owner && !isRunning(owner)) await rm(path, { force: true });
		else if (Date.now() > deadline) throw new Error(`Timed out waiting for ${path} (process ${owner})`);
		else await Bun.sleep(100);
	}
	try {
		return await action();
	} finally {
		await rm(path, { force: true });
	}
}
