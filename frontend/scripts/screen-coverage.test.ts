import { expect, test } from "bun:test";
import { join } from "node:path";
import { coverageProblems, listModals, listScreens, readSources, type Sources } from "./screen-coverage";

const sources = (changes: Partial<Sources> = {}): Sources => ({
	files: ["src/components/ui/Modal.tsx", "src/routes/tags/components/TagModal.tsx"],
	pending: {},
	routeTree: "\n  to:\n    | '/tags'\n    | '/utm/$'\n  id:\n    | '/_layout'\n",
	specs: { "tags.spec.ts": 'covers({\n\tmodals: ["TagModal"],\n\tscreens: ["/tags", "/utm/$"],\n});' },
	...changes,
});

test("every screen and modal of the app is covered by a browser spec or pending", async () => {
	expect(coverageProblems(await readSources(join(import.meta.dir, "..")))).toEqual([]);
});

test("the inventory has the destinations and the components named Modal", () => {
	expect(listScreens(sources().routeTree)).toEqual(["/tags", "/utm/$"]);
	expect(
		listModals([
			"src/ui/Modal.tsx",
			"src/ui/ModalFooter.tsx",
			"src/ui/CollapsibleModalSection.tsx",
			"src/ui/FeeModal/FeeModal.tsx",
			"src/ui/FeeModal/Row.tsx",
		]),
	).toEqual(["FeeModal"]);
});

test("a complete declaration has no problems", () => {
	expect(coverageProblems(sources())).toEqual([]);
});

test("a removed spec leaves its screens and modals uncovered", () => {
	expect(coverageProblems(sources({ specs: {} }))).toEqual([
		'No browser spec covers the screen "/tags"',
		'No browser spec covers the screen "/utm/$"',
		'No browser spec covers the modal "TagModal"',
	]);
});

test("pending items excuse a missing spec, but only until it exists", () => {
	const pending = { "tags.json": { modals: ["TagModal"], screens: ["/tags", "/utm/$"] } };
	expect(coverageProblems(sources({ pending, specs: {} }))).toEqual([]);
	expect(coverageProblems(sources({ pending }))).toHaveLength(3);
});

test("names that no longer exist are refused in specs and in pending lists", () => {
	const specs = { ...sources().specs, "old.spec.ts": 'covers({ screens: ["/old"] });' };
	const pending = { "old.json": { modals: ["OldModal"] } };
	expect(coverageProblems(sources({ pending, specs }))).toEqual([
		'old.spec.ts covers the screen "/old", which does not exist',
		'old.json lists the modal "OldModal", which does not exist',
	]);
});
