import { readdir } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

/** What a route has to prove over HTTP: that it works, and that it refuses something. */
export type Kind = "refusal" | "success";
const KINDS: Kind[] = ["success", "refusal"];

/** Handed over by each server a suite started (`backend/tests/support/api.ts`). */
export interface OperationReport {
	exercised: Record<string, Kind[]>;
	operations: string[];
}

/** `backend/tests/api/operations/<module>.json`. One file per module, so parallel work never meets in it. */
export interface OperationList {
	/** Kept for good, with the reason. */
	exceptions?: Record<string, Partial<Record<Kind, string>>>;
	/** Still to be written. It can only shrink. */
	pending?: Record<string, Kind[]>;
}

export const LISTS = resolve(import.meta.dir, "../../backend/tests/api/operations");
const SUITE = /^backend\/tests\/api\/([\w-]+)\.integration\.test\.ts$/;

/** `/auth/*` belongs to Better Auth and `/static/*` only serves files. */
export const isOwnOperation = (operation: string) => !operation.endsWith("/*");

/** First segment of the path: `units` for `PATCH /units/{unitId}/hours`. */
export const moduleOfOperation = (operation: string) => operation.split("/")[1]!;

/** Modules whose every suite is among the ones that ran; a partial run cannot tell what is missing. */
export function provenModules(modules: string[], suites: string[], ran: string[]) {
	const own = (module: string, files: string[]) =>
		files.filter(file => {
			const name = SUITE.exec(file)?.[1];
			return (
				name === module ||
				modules
					.filter(each => name?.startsWith(`${each}-`))
					.sort()
					.at(-1) === module
			);
		});
	const everything = suites.every(suite => ran.includes(suite));
	return modules.filter(module => {
		const files = own(module, suites);
		return everything || (files.length > 0 && files.every(file => ran.includes(file)));
	});
}

export function findOperationProblems(
	reports: OperationReport[],
	lists: Record<string, OperationList>,
	modules: string[],
): string[] {
	const operations = new Set(reports.flatMap(report => report.operations).filter(isOwnOperation));
	const proven = (operation: string, kind: Kind) =>
		reports.some(report => report.exercised[operation]?.includes(kind));
	const problems: string[] = [];
	for (const module of modules) {
		const { exceptions = {}, pending = {} } = lists[module] ?? {};
		for (const operation of new Set([...Object.keys(exceptions), ...Object.keys(pending)]))
			if (!operations.has(operation) || moduleOfOperation(operation) !== module)
				problems.push(`${operation}: listed in ${module}.json, but not an operation of this module`);
		for (const operation of operations) {
			if (moduleOfOperation(operation) !== module) continue;
			for (const kind of KINDS) {
				const listed = pending[operation]?.includes(kind) || exceptions[operation]?.[kind];
				if (proven(operation, kind)) {
					if (listed)
						problems.push(`${operation}: ${kind} is tested, remove it from ${module}.json`);
				} else if (!listed) problems.push(`${operation}: no test of a ${kind}`);
			}
		}
	}
	for (const module of Object.keys(lists))
		if (![...operations].some(operation => moduleOfOperation(operation) === module))
			problems.push(`${module}.json: the API has no such module`);
	return problems;
}

/** Problems of a finished run and how many operations are complete. Undefined when no server was called. */
export async function checkOperations(directory: string, suites: string[], ran: string[]) {
	const read = async <T>(folder: string) =>
		Promise.all(
			(await readdir(folder).catch(() => [])).map(
				async file =>
					[basename(file, ".json"), (await Bun.file(join(folder, file)).json()) as T] as const,
			),
		);
	const reports = (await read<OperationReport>(directory)).map(([, report]) => report);
	if (!reports.length) return undefined;
	const lists = Object.fromEntries(await read<OperationList>(LISTS));
	const operations = [...new Set(reports.flatMap(report => report.operations))].filter(isOwnOperation);
	const modules = provenModules([...new Set(operations.map(moduleOfOperation))].sort(), suites, ran);
	const selected = operations.filter(operation => modules.includes(moduleOfOperation(operation)));
	const complete = selected.filter(operation => {
		const list = lists[moduleOfOperation(operation)];
		return KINDS.every(
			kind =>
				list?.exceptions?.[operation]?.[kind] ||
				reports.some(report => report.exercised[operation]?.includes(kind)),
		);
	});
	return {
		complete: complete.length,
		problems: findOperationProblems(reports, lists, modules),
		total: selected.length,
	};
}
