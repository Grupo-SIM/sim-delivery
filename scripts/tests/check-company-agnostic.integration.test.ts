import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const script = `${import.meta.dir}/../check-company-agnostic.ts`;
let root = "";
afterEach(() => rm(root, { force: true, recursive: true }));

async function check(file: string, source: string) {
	root = await mkdtemp(join(tmpdir(), "company-agnostic-"));
	await Bun.write(join(root, file), source);
	const { exitCode, stderr } = Bun.spawnSync([process.execPath, script, root]);
	return { exitCode, message: stderr.toString() };
}

test.each([
	['if (company.slug === "acme") restart();', "compares a company slug"],
	['const isAcme = "acme" === unit.company.slug;', "compares a company slug"],
	['if (process.env.COMPANY_SLUG !== "acme") return;', "compares a company slug"],
	['const site = "https://delivery.zerograusorvetesac.com";', "names a real client"],
	['import { emailBranding } from "@/shared/infra/branding";', "fixed at build time"],
])("refuses %s", async (source, reason) => {
	const { exitCode, message } = await check("backend/src/modules/example.ts", source);
	expect(exitCode).toBe(1);
	expect(message).toContain("backend/src/modules/example.ts:1");
	expect(message).toContain(reason);
});

test("accepts code that reads the company at runtime, and test files", async () => {
	expect(
		(await check("backend/src/example.ts", "if (company.slug === slug) return company;")).exitCode,
	).toBe(0);
	expect(
		(await check("backend/src/example.test.ts", 'if (company.slug === "zero-grau") return;')).exitCode,
	).toBe(0);
});
