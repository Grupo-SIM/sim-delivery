import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ZodType } from "zod";
import * as generated from "@/lib/api/generated/api/zod";

/**
 * The contract every simulated answer and every body sent by the app is checked against: the operations of the
 * OpenAPI document and the Zod schemas Kubb generates from it. When the API changes and a mock does not, tests fail.
 */
interface OpenApi {
	paths: Record<string, Record<string, { operationId?: string }>>;
}

export interface Operation {
	/** As in the OpenAPI document, without the trailing slash: `PATCH /coupons/{couponId}`. */
	key: string;
	params: (path: string) => Record<string, string> | undefined;
	schemas: { body?: ZodType; query?: ZodType; response: (status: number) => ZodType | undefined };
}

const normalize = (name: string) => name.replaceAll(/[^a-z0-9]/gi, "").toLowerCase();
const schemas = new Map(
	Object.entries(generated).map(([name, schema]) => [normalize(name), schema as ZodType]),
);

export const trimPath = (path: string) => path.replace(/\/+$/, "") || "/";

function pathMatcher(template: string): Operation["params"] {
	const names = [...template.matchAll(/\{([^}]+)\}/g)].map(match => match[1]!);
	const pattern = new RegExp(`^${template.replaceAll(".", "\\.").replaceAll(/\{[^}]+\}/g, "([^/]+)")}$`);
	return path => {
		const match = pattern.exec(path);
		return match
			? Object.fromEntries(names.map((name, index) => [name, decodeURIComponent(match[index + 1]!)]))
			: undefined;
	};
}

function readOperations(): Operation[] {
	const file = join(import.meta.dirname, "../../../../../backend/out/openapi.json");
	const document = JSON.parse(readFileSync(file, "utf8")) as OpenApi;
	return (
		Object.entries(document.paths)
			.flatMap(([path, methods]) =>
				Object.entries(methods).map(([method, { operationId = "" }]) => {
					const schema = (suffix: string) => schemas.get(normalize(operationId + suffix));
					return {
						key: `${method.toUpperCase()} ${trimPath(path)}`,
						params: pathMatcher(trimPath(path)),
						schemas: {
							body: schema("MutationRequestSchema"),
							query: schema("QueryParamsSchema"),
							response: (status: number) => schema(`${status}Schema`),
						},
					};
				}),
			)
			// `/orders/mine` before `/orders/{orderId}`.
			.sort((a, b) => a.key.split("{").length - b.key.split("{").length)
	);
}

export const operations = readOperations();
const byKey = new Map(operations.map(operation => [operation.key, operation]));

/** Better Auth answers these itself, so the OpenAPI document only has a wildcard for them. */
const isAuthPath = (key: string) => /^[A-Z]+ \/auth\//.test(key);

export const isKnownOperation = (key: string) => byKey.has(key) || isAuthPath(key);

export function findOperation(method: string, path: string) {
	for (const operation of operations) {
		if (!operation.key.startsWith(`${method} `)) continue;
		const params = operation.params(path);
		if (params) return { operation, params };
	}
	const key = `${method} ${path}`;
	return isAuthPath(key)
		? {
				operation: { key, params: () => ({}), schemas: { response: () => undefined } } as Operation,
				params: {},
			}
		: undefined;
}

/** Fields the schema does not declare, which it silently drops. */
function undeclared(sent: unknown, parsed: unknown, path = ""): string[] {
	if (typeof sent !== "object" || sent === null || typeof parsed !== "object" || parsed === null) return [];
	// A free-form object: the schema declares no field at all.
	if (path && Object.keys(parsed).length === 0) return [];
	return Object.entries(sent).flatMap(([name, value]) => {
		const field = path ? `${path}.${name}` : name;
		if (!(name in parsed)) return [`${field}: not in the contract`];
		return undeclared(value, (parsed as Record<string, unknown>)[name], field);
	});
}

/** What is wrong with `value`, as the text of each problem. */
export function contractProblems(schema: ZodType | undefined, value: unknown): string[] {
	if (!schema) return [];
	const result = schema.safeParse(value);
	return result.success
		? undeclared(value, result.data)
		: result.error.issues.map(issue => `${issue.path.join(".") || "(root)"}: ${issue.message}`);
}

/** Query values travel as text: numbers and booleans are compared after being read back. */
export function queryProblems(schema: ZodType | undefined, query: URLSearchParams): string[] {
	if (!schema) return [];
	const raw = Object.fromEntries(query);
	const read = Object.fromEntries(
		Object.entries(raw).map(([name, value]) => {
			if (value === "true" || value === "false") return [name, value === "true"];
			return [name, value !== "" && !Number.isNaN(Number(value)) ? Number(value) : value];
		}),
	);
	const problems = contractProblems(schema, raw);
	return problems.length && !contractProblems(schema, read).length ? [] : problems;
}
