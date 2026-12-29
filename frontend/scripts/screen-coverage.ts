/**
 * Compares the screens and modals of the app with the ones declared by the browser specs (`covers({ ... })`).
 *
 * Usage: bun ./scripts/screen-coverage.ts
 *
 * There is no list of exceptions: a new screen or modal needs its spec.
 */
import { join } from "node:path";

export interface Sources {
	/** Text of each spec, by path. */
	specs: Record<string, string>;
	/** Path of every file of the app. */
	files: string[];
	routeTree: string;
}

type Kind = "modals" | "screens";

/** Destinations of the generated route tree; layouts are not among them. */
export function listScreens(routeTree: string): string[] {
	const block = /\n {2}to:\n((?: {4}\| '[^']+'\n)+)/.exec(routeTree)?.[1];
	if (!block) throw new Error("routeTree.gen.ts no longer lists its destinations as expected");
	return [...block.matchAll(/'([^']+)'/g)].map(match => match[1]!);
}

/** Components named `<Something>Modal`, as a file or as a folder. */
export function listModals(files: string[]): string[] {
	return [
		...new Set(
			files.flatMap(file => file.split("/").map(part => /^([A-Z]\w*Modal)(?:\.tsx)?$/.exec(part)?.[1])),
		),
	].filter(name => name !== undefined && name !== "Modal") as string[];
}

function declared(spec: string, kind: Kind): string[] {
	return [...spec.matchAll(/\bcovers\(\{([\s\S]*?)\}\)/g)].flatMap(([, body]) => {
		const list = new RegExp(`\\b${kind}:\\s*\\[([^\\]]*)\\]`).exec(body!)?.[1] ?? "";
		return [...list.matchAll(/["'`]([^"'`]+)["'`]/g)].map(match => match[1]!);
	});
}

/** Everything wrong, one line each. */
export function coverageProblems({ files, routeTree, specs }: Sources): string[] {
	const existing = { modals: listModals(files), screens: listScreens(routeTree) };
	return (["screens", "modals"] as const).flatMap(kind => {
		const name = kind.slice(0, -1);
		const known = new Set(existing[kind]);
		const covered = new Set<string>();
		const problems: string[] = [];
		for (const [file, text] of Object.entries(specs))
			for (const item of declared(text, kind)) {
				covered.add(item);
				if (!known.has(item)) problems.push(`${file} covers the ${name} "${item}", which does not exist`);
			}
		for (const item of existing[kind])
			if (!covered.has(item)) problems.push(`No browser spec covers the ${name} "${item}"`);
		return problems;
	});
}

export async function readSources(root: string): Promise<Sources> {
	const scan = async (pattern: string) =>
		(await Array.fromAsync(new Bun.Glob(pattern).scan({ cwd: root }))).sort();
	const read = async <Value>(paths: string[], parse: (path: string) => Promise<Value>) =>
		Object.fromEntries(await Promise.all(paths.map(async path => [path, await parse(path)] as const)));
	const [files, specs] = await Promise.all([scan("src/**/*.tsx"), scan("tests/browser/**/*.spec.ts")]);
	return {
		files,
		routeTree: await Bun.file(join(root, "src/routeTree.gen.ts")).text(),
		specs: await read(specs, path => Bun.file(join(root, path)).text()),
	};
}

if (import.meta.main) {
	const sources = await readSources(join(import.meta.dir, ".."));
	const problems = coverageProblems(sources);
	for (const problem of problems) console.error(problem);
	console.log(
		`${listScreens(sources.routeTree).length} screens and ${listModals(sources.files).length} modals`,
	);
	process.exit(problems.length ? 1 : 0);
}
