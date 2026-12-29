import { expect, test } from "bun:test";
import { type Schema, sample, schemaProblems } from "../../backend/tests/support/schema";
import { findOperationProblems, moduleOfOperation, provenModules } from "../testing/operations";

const operations = ["GET /coupons", "POST /coupons", "GET /units/{unitId}/products", "GET /auth/*"];
const both = ["success" as const, "refusal" as const];
const everything = { exercised: Object.fromEntries(operations.map(name => [name, both])), operations };
const modules = ["coupons", "units"];

test("the module of an operation is the first segment of its path", () => {
	expect(operations.slice(0, 3).map(moduleOfOperation)).toEqual(["coupons", "coupons", "units"]);
});

test("a route without a success and a refusal is a failure, and /auth/* is not a route of the project", () => {
	expect(findOperationProblems([everything], {}, modules)).toEqual([]);
	const reports = [
		{ exercised: { "GET /coupons": ["success" as const] }, operations },
		{ exercised: { "GET /units/{unitId}/products": both, "POST /coupons": both }, operations },
	];
	expect(findOperationProblems(reports, {}, modules)).toEqual(["GET /coupons: no test of a refusal"]);
	expect(findOperationProblems(reports, {}, ["units"])).toEqual([]);
});

test("the two suites of a module add up", () => {
	const part = (kind: "refusal" | "success") => ({
		exercised: Object.fromEntries(operations.map(name => [name, [kind]])),
		operations,
	});
	expect(findOperationProblems([part("success"), part("refusal")], {}, modules)).toEqual([]);
});

test("a listed route is accepted until it is tested, then has to leave the list", () => {
	const none = { exercised: {}, operations: ["GET /coupons"] };
	const lists = { coupons: { exceptions: { "GET /coupons": { refusal: "public" } }, pending: {} } };
	expect(findOperationProblems([none], lists, ["coupons"])).toEqual(["GET /coupons: no test of a success"]);
	const pending = { coupons: { pending: { "GET /coupons": both } } };
	expect(findOperationProblems([none], pending, ["coupons"])).toEqual([]);
	expect(findOperationProblems([everything], pending, modules)).toEqual([
		"GET /coupons: success is tested, remove it from coupons.json",
		"GET /coupons: refusal is tested, remove it from coupons.json",
	]);
});

test("a list cannot name a route or a module the API does not have", () => {
	const lists = { coupons: { pending: { "GET /units/{unitId}/products": both } }, gone: {} };
	const problems = findOperationProblems([everything], lists, modules).join("\n");
	expect(problems).toContain("not an operation of this module");
	expect(problems).toContain("gone.json");
});

test("a filtered run answers only for the modules whose suites all ran", () => {
	const file = (name: string) => `backend/tests/api/${name}.integration.test.ts`;
	const suites = ["orders", "orders-events", "product-reviews", "products", "permissions"].map(file);
	const all = ["orders", "product-reviews", "products", "tags"];
	expect(provenModules(all, suites, [file("orders")])).toEqual([]);
	expect(provenModules(all, suites, [file("orders"), file("orders-events")])).toEqual(["orders"]);
	expect(provenModules(all, suites, [file("products"), file("permissions")])).toEqual(["products"]);
	expect(provenModules(all, suites, suites)).toEqual(all);
});

const schema: Schema = {
	properties: {
		at: { anyOf: [{ type: "Date" }, { format: "date-time", type: "string" }] },
		cents: {
			anyOf: [
				{ format: "integer", type: "string" },
				{ minimum: 1, type: "integer" },
			],
			minimum: 1,
		},
		items: { items: { enum: ["a", "b"], type: "string" }, minItems: 1, type: "array" },
		note: { type: "string" },
		owner: { anyOf: [{ minLength: 1, type: "string" }, { type: "null" }], nullable: true },
	},
	required: ["at", "cents", "items", "owner"],
	type: "object",
};
const valid = { at: "2026-01-01T10:00:00.000Z", cents: 5, items: ["a"], owner: null };

test("an answer is compared with the published contract", () => {
	expect(schemaProblems(schema, valid)).toEqual([]);
	for (const [change, problem] of [
		[{ at: "yesterday" }, "body.at"],
		[{ cents: 0 }, "body.cents"],
		[{ cents: undefined }, "body.cents"],
		[{ items: ["c"] }, "body.items[0]"],
		[{ items: [] }, "body.items"],
		[{ note: 1 }, "body.note"],
		[{ owner: "" }, "body.owner"],
	] as const)
		expect(schemaProblems(schema, { ...valid, ...change }).join()).toContain(problem);
	const { owner: _, ...incomplete } = valid;
	expect(schemaProblems(schema, incomplete)).toEqual(["body.owner is missing"]);
});

test("a schema this validator does not understand throws instead of passing", () => {
	expect(() => schemaProblems({ oneOf: [] } as Schema, 1)).toThrow("oneOf");
	expect(() => schemaProblems({ type: "bigint" }, 1)).toThrow("bigint");
});

test("a sample is accepted by its own schema and uses the known values", () => {
	expect(schemaProblems(schema, sample(schema))).toEqual([]);
	expect(sample(schema, { owner: "unit-1" })).toMatchObject({ owner: "unit-1" });
	expect(() => sample({ pattern: "^never matched [0-9]{9}$", type: "string" }, {}, "code")).toThrow(
		'"code"',
	);
});
