export interface FileCoverage {
	functions: { found: number; hit: number };
	/** Executions by line; Bun lists only the lines that hold code. */
	lines: Map<number, number>;
}
export type Coverage = Map<string, FileCoverage>;

/** Reads one lcov of Bun, which has neither function names nor branches. `resolvePath` names each file. */
export function parseLcov(text: string, resolvePath: (path: string) => string): Coverage {
	const coverage: Coverage = new Map();
	let current: FileCoverage | undefined;
	for (const line of text.split("\n")) {
		const value = line.slice(line.indexOf(":") + 1);
		if (line.startsWith("SF:")) {
			current = { functions: { found: 0, hit: 0 }, lines: new Map() };
			coverage.set(resolvePath(value), current);
		} else if (!current) continue;
		else if (line.startsWith("FNF:")) current.functions.found = Number(value);
		else if (line.startsWith("FNH:")) current.functions.hit = Number(value);
		else if (line.startsWith("DA:")) {
			const [number, hits] = value.split(",").map(Number);
			current.lines.set(number!, hits!);
		}
	}
	return coverage;
}

const missingFunctions = ({ found, hit }: FileCoverage["functions"]) => found - hit;

/**
 * Joins the runs of a file. A line is covered when any run executed it. One that no run executed is a gap only if
 * every run lists it: Bun also lists blank lines and comments of a function that did not run.
 * Functions cannot be joined, because the reports only count them: the best run is kept, so a file needs one process
 * in which every function runs.
 */
export function mergeCoverage(reports: Coverage[]): Coverage {
	const runs = new Map<string, FileCoverage[]>();
	for (const report of reports)
		for (const [file, coverage] of report) runs.set(file, [...(runs.get(file) ?? []), coverage]);
	return new Map(
		[...runs].map(([file, each]) => {
			const lines = new Map<number, number>();
			for (const line of new Set(each.flatMap(run => [...run.lines.keys()]))) {
				const hits = each.reduce((sum, run) => sum + (run.lines.get(line) ?? 0), 0);
				if (hits || each.every(run => run.lines.has(line))) lines.set(line, hits);
			}
			const functions = each
				.map(run => run.functions)
				.reduce((best, next) => (missingFunctions(next) < missingFunctions(best) ? next : best));
			return [file, { functions, lines }];
		}),
	);
}

/**
 * Bun 1.3 counts the constructor of a class that declares none, and never as executed. Removes those from the
 * functions of the file.
 */
export function withoutImplicitConstructors(coverage: FileCoverage, source: string): FileCoverage {
	const classes = source.match(/^(?:export )?(?:default )?(?:abstract )?class \w+/gm)?.length ?? 0;
	const implicit = Math.max(0, classes - (source.match(/^\s+constructor\(/gm)?.length ?? 0));
	const { found, hit } = coverage.functions;
	return { ...coverage, functions: { found: Math.max(hit, found - implicit), hit } };
}

/** `12-14, 20` */
export function lineRanges(lines: number[]): string {
	const ranges: [number, number][] = [];
	for (const line of [...lines].sort((a, b) => a - b)) {
		const last = ranges.at(-1);
		if (last && line === last[1] + 1) last[1] = line;
		else ranges.push([line, line]);
	}
	return ranges.map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`)).join(", ");
}

/** What is still untested in a file, or undefined when it is complete. */
export function gap(coverage: FileCoverage | undefined): string | undefined {
	if (!coverage) return "never loaded by a test";
	const missing = [...coverage.lines].filter(([, hits]) => !hits).map(([line]) => line);
	const functions = missingFunctions(coverage.functions);
	const parts = [
		missing.length ? `lines ${lineRanges(missing)}` : "",
		functions ? `${functions} of ${coverage.functions.found} functions not run in a single process` : "",
	].filter(Boolean);
	return parts.length ? parts.join("; ") : undefined;
}

/** Incomplete files by path, with the Bun versions (`1.3`) that see the gap: each version counts lines differently. */
export type Pending = Record<string, string[]>;

export interface Verdict {
	/** Listed as pending, but complete in this version: the entry must go. */
	completed: string[];
	/** Incomplete and not listed. */
	incomplete: { file: string; gap: string }[];
	/** Incomplete and listed. */
	pending: { file: string; gap: string }[];
	/** Listed, but the file is not a use case (any more). */
	unknown: string[];
}

export function judge(
	useCases: string[],
	coverage: Coverage,
	pending: Pending,
	version: string,
	{ selected = () => true }: { selected?: (file: string) => boolean } = {},
): Verdict {
	const known = new Set(Object.values(pending).flat()).has(version);
	// A version without entries of its own follows what the others see, without asking to remove anything.
	const isPending = (file: string) => (known ? pending[file]?.includes(version) : file in pending) ?? false;
	const verdict: Verdict = {
		completed: [],
		incomplete: [],
		pending: [],
		unknown: Object.keys(pending).filter(file => !useCases.includes(file)),
	};
	for (const file of useCases.filter(selected)) {
		const missing = gap(coverage.get(file));
		if (missing) verdict[isPending(file) ? "pending" : "incomplete"].push({ file, gap: missing });
		else if (known && isPending(file)) verdict.completed.push(file);
	}
	return verdict;
}

/** The list without what is complete in this version. It never adds a file. */
export function prune(pending: Pending, { completed, unknown }: Verdict, version: string): Pending {
	return Object.fromEntries(
		Object.entries(pending)
			.filter(([file]) => !unknown.includes(file))
			.map(
				([file, versions]) =>
					[
						file,
						completed.includes(file) ? versions.filter(each => each !== version) : versions,
					] as const,
			)
			.filter(([, versions]) => versions.length)
			.sort(([a], [b]) => (a < b ? -1 : 1)),
	);
}
