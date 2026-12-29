/** Above this, a file should be split: it delays the whole run. */
export const SLOW_FILE_SECONDS = 75;

/** Tests here call the code directly; every other backend test talks to the bundle over HTTP. */
const IN_PROCESS = /^backend\/tests\/use-cases\//;

export const needsBundle = (file: string) => !IN_PROCESS.test(file);

/** Files whose path contains any of the filters; each filter must select something, so a typo never passes. */
export function selectFiles(files: string[], filters: string[]) {
	const unmatched = filters.filter(filter => !files.some(file => file.includes(filter)));
	if (!files.length || unmatched.length)
		throw new Error(`No tests selected: ${unmatched.join(", ") || "none exist"}`);
	return filters.length ? files.filter(file => filters.some(filter => file.includes(filter))) : files;
}

/** Module of a use case suite: `orders` for `orders.integration.test.ts` and `orders-create.integration.test.ts`. */
export function moduleOf(file: string, modules: string[]) {
	const name = IN_PROCESS.test(file) ? file.replace(IN_PROCESS, "").split(".")[0] : undefined;
	return modules
		.filter(module => name === module || name?.startsWith(`${module}-`) || name?.startsWith(`${module}/`))
		.sort((a, b) => b.length - a.length)[0];
}

/** A skipped, pending or missing test would otherwise look like a pass. */
export function reportProblem(xml: string) {
	if (!/<testcase\b/.test(xml)) return "no test ran";
	if (/<(?:skipped|todo)\b/.test(xml)) return "a test was skipped or left as todo";
	return undefined;
}

/** Runs every item with at most `limit` at a time, starting in order. */
export async function runPool<T>(items: T[], limit: number, run: (item: T) => Promise<void>) {
	const queue = [...items];
	await Promise.all(
		Array.from({ length: Math.min(limit, queue.length) }, async () => {
			for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item);
		}),
	);
}
