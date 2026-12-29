import { Database } from "bun:sqlite";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * Runs `action` while no other process holds `path`. The lock belongs to the operating system, through an empty SQLite
 * file: it is released even when its process is killed, so nobody has to guess whether a lock left behind is still valid.
 */
export async function withLock<T>(path: string, action: () => Promise<T>, timeoutMs = 300_000): Promise<T> {
	await mkdir(dirname(path), { recursive: true });
	const deadline = Date.now() + timeoutMs;
	const lock = new Database(`${path}.sqlite`);
	try {
		while (true) {
			try {
				lock.run("BEGIN EXCLUSIVE");
				break;
			} catch (error) {
				if (!String((error as { code?: string }).code).startsWith("SQLITE_BUSY")) throw error;
			}
			if (Date.now() > deadline) throw new Error(`Timed out waiting for ${path}`);
			await Bun.sleep(100);
		}
		return await action();
	} finally {
		lock.close();
	}
}
