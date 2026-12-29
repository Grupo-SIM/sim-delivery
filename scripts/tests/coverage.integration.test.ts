import { expect, test } from "bun:test";
import {
	type Coverage,
	type FileCoverage,
	findGaps,
	gap,
	lineRanges,
	mergeCoverage,
	parseLcov,
	withoutImplicitConstructors,
} from "../testing/coverage";

const file = (lines: [number, number][], found = 1, hit = found): FileCoverage => ({
	functions: { found, hit },
	lines: new Map(lines),
});
const complete = file([[1, 3]]);
const partial = file([
	[1, 3],
	[2, 0],
]);

test("reads the files, functions and lines of an lcov", () => {
	const lcov =
		"TN:\nSF:src/a.ts\nFNF:3\nFNH:2\nDA:1,5\nDA:2,0\nLF:2\nLH:1\nend_of_record\nSF:src/b.ts\nFNF:0\nFNH:0\n";
	const coverage = parseLcov(lcov, path => `backend/${path}`);
	expect([...coverage.keys()]).toEqual(["backend/src/a.ts", "backend/src/b.ts"]);
	expect(gap(coverage.get("backend/src/a.ts"))).toBe(
		"lines 2; 1 of 3 functions not run in a single process",
	);
});

test("a line tested by either suite is covered", () => {
	const unit: Coverage = new Map([
		[
			"a",
			file([
				[1, 1],
				[2, 0],
				[3, 0],
			]),
		],
	]);
	const integration: Coverage = new Map([
		[
			"a",
			file([
				[1, 1],
				[2, 4],
				[3, 0],
			]),
		],
	]);
	expect(gap(mergeCoverage([unit, integration]).get("a"))).toBe("lines 3");
});

test("a line that a run does not consider code is not a gap", () => {
	const executed: Coverage = new Map([
		[
			"a",
			file([
				[1, 1],
				[3, 1],
			]),
		],
	]);
	const onlyLoaded: Coverage = new Map([
		[
			"a",
			file([
				[1, 1],
				[2, 0],
				[3, 0],
			]),
		],
	]);
	expect(gap(mergeCoverage([executed, onlyLoaded]).get("a"))).toBeUndefined();
});

test("functions need one run that executes all of them", () => {
	const half: Coverage = new Map([["a", file([[1, 1]], 2, 1)]]);
	const whole: Coverage = new Map([["a", file([[1, 1]], 2, 2)]]);
	expect(gap(mergeCoverage([half, half]).get("a"))).toContain("1 of 2 functions");
	expect(gap(mergeCoverage([half, whole]).get("a"))).toBeUndefined();
});

test("only constructors that are not declared are discounted", () => {
	const measured = file([[1, 1]], 2, 1);
	const without = "export class A {\n\trun() {}\n}\n";
	expect(withoutImplicitConstructors(measured, without).functions).toEqual({ found: 1, hit: 1 });
	const declared = "export class A {\n\tconstructor(a: string) {}\n\trun() {}\n}\n";
	expect(withoutImplicitConstructors(measured, declared).functions).toEqual({ found: 2, hit: 1 });
});

test("missing lines are shown as ranges", () => {
	expect(lineRanges([14, 12, 13, 20])).toBe("12-14, 20");
});

test("every incomplete use case is a gap, even when no test loads it", () => {
	const coverage: Coverage = new Map([
		["complete", complete],
		["partial", partial],
		["not a use case", partial],
	]);
	expect(findGaps(["complete", "partial", "unloaded"], coverage)).toEqual([
		{ file: "partial", gap: "lines 2" },
		{ file: "unloaded", gap: "never loaded by a test" },
	]);
});
