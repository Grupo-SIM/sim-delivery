/** Schema as the API publishes it: JSON Schema plus `type: "Date"` and `nullable`, which general validators refuse. */
export interface Schema {
	additionalProperties?: boolean | Schema;
	anyOf?: Schema[];
	const?: unknown;
	default?: unknown;
	description?: string;
	enum?: unknown[];
	exclusiveMinimum?: number;
	format?: string;
	items?: Schema;
	maxItems?: number;
	maximum?: number;
	maxLength?: number;
	maxSize?: string;
	minimum?: number;
	minItems?: number;
	minLength?: number;
	nullable?: boolean;
	pattern?: string;
	patternProperties?: Record<string, Schema>;
	properties?: Record<string, Schema>;
	required?: string[];
	type?: string;
	uniqueItems?: boolean;
}

const KNOWN = new Set<string>([
	...[
		"additionalProperties",
		"anyOf",
		"const",
		"default",
		"description",
		"enum",
		"exclusiveMinimum",
		"format",
	],
	...["items", "maxItems", "maximum", "maxLength", "maxSize", "minimum", "minItems", "minLength", "nullable"],
	...["pattern", "patternProperties", "properties", "required", "type", "uniqueItems"],
]);

const FORMATS: Record<string, RegExp> = {
	date: /^\d{4}-\d{2}-\d{2}/,
	"date-time": /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/,
	email: /^[^\s@]+@[^\s@]+$/,
	integer: /^-?\d+$/,
	numeric: /^-?\d+(?:\.\d+)?$/,
	uri: /^[a-z][a-z0-9+.-]*:/i,
	uuid: /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i,
};

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const TYPES: Record<string, (value: unknown) => boolean> = {
	array: Array.isArray,
	boolean: value => typeof value === "boolean",
	// Dates reach the client as text.
	Date: value => typeof value === "string" && !Number.isNaN(Date.parse(value)),
	integer: Number.isInteger,
	null: value => value === null,
	number: value => typeof value === "number",
	object: isObject,
	string: value => typeof value === "string",
};

/** Where the value differs from the schema. A keyword nobody taught this function throws instead of passing. */
export function schemaProblems(schema: Schema, value: unknown, path = "body"): string[] {
	const unknown = Object.keys(schema).filter(key => !KNOWN.has(key));
	if (unknown.length) throw new Error(`Unknown schema keyword at ${path}: ${unknown.join(", ")}`);
	if (value === null && schema.nullable) return [];
	if (schema.anyOf) {
		const options = schema.anyOf.map(option => schemaProblems(option, value, path));
		return options.some(problems => !problems.length)
			? []
			: [`${path} matches no option: ${options.map(problems => problems[0]).join(" | ")}`];
	}
	if (schema.type) {
		const matches = TYPES[schema.type];
		if (!matches) throw new Error(`Unknown schema type at ${path}: ${schema.type}`);
		if (!matches(value)) return [`${path} should be ${schema.type}, got ${JSON.stringify(value)}`];
	}
	const problems: string[] = [];
	const check = (valid: boolean, rule: string) => {
		if (!valid) problems.push(`${path} breaks ${rule}: ${JSON.stringify(value)}`);
	};
	if ("const" in schema) check(value === schema.const, `const ${JSON.stringify(schema.const)}`);
	if (schema.enum) check(schema.enum.includes(value), `enum ${schema.enum.join("|")}`);
	if (typeof value === "string") {
		check(value.length >= (schema.minLength ?? 0), "minLength");
		check(value.length <= (schema.maxLength ?? Number.POSITIVE_INFINITY), "maxLength");
		if (schema.pattern) check(new RegExp(schema.pattern).test(value), `pattern ${schema.pattern}`);
		if (schema.format) check(FORMATS[schema.format]?.test(value) ?? true, `format ${schema.format}`);
	}
	if (typeof value === "number") {
		check(value >= (schema.minimum ?? Number.NEGATIVE_INFINITY), "minimum");
		check(value > (schema.exclusiveMinimum ?? Number.NEGATIVE_INFINITY), "exclusiveMinimum");
		check(value <= (schema.maximum ?? Number.POSITIVE_INFINITY), "maximum");
	}
	if (Array.isArray(value)) {
		check(value.length >= (schema.minItems ?? 0), "minItems");
		check(value.length <= (schema.maxItems ?? Number.POSITIVE_INFINITY), "maxItems");
		const { items } = schema;
		if (items)
			problems.push(...value.flatMap((item, index) => schemaProblems(items, item, `${path}[${index}]`)));
	}
	if (isObject(value)) problems.push(...objectProblems(schema, value, path));
	return problems;
}

function objectProblems(schema: Schema, value: Record<string, unknown>, path: string): string[] {
	const problems = (schema.required ?? [])
		.filter(key => !(key in value))
		.map(key => `${path}.${key} is missing`);
	for (const [key, item] of Object.entries(value)) {
		const pattern = Object.keys(schema.patternProperties ?? {}).find(each => new RegExp(each).test(key));
		const additional = schema.additionalProperties;
		const expected =
			schema.properties?.[key] ??
			(pattern !== undefined ? schema.patternProperties?.[pattern] : undefined) ??
			(isObject(additional) ? (additional as Schema) : undefined);
		if (expected) problems.push(...schemaProblems(expected, item, `${path}.${key}`));
		else if (additional === false) problems.push(`${path}.${key} is not in the contract`);
	}
	return problems;
}

const TEXTS = [
	"sample",
	"1",
	"1234",
	"12345678",
	"50000000",
	"08:00",
	"PE",
	"#111111",
	"/sample",
	"sample.png",
];

/**
 * Smallest value the schema accepts: required fields only. `known` fills the fields that must name a real row, by the
 * name of the field.
 */
export function sample(schema: Schema, known: Record<string, unknown> = {}, name = ""): unknown {
	if (name in known) return known[name];
	if ("const" in schema) return schema.const;
	if (schema.enum) return schema.enum[0];
	if (schema.anyOf) {
		// Numbers and dates also accept text; the typed option is the one the screens send.
		const score = ({ format, type }: Schema) =>
			type === "null" ? 3 : type === "Date" ? 2 : format === "integer" || format === "numeric" ? 1 : 0;
		return sample([...schema.anyOf].sort((a, b) => score(a) - score(b))[0]!, known, name);
	}
	switch (schema.type) {
		case "object":
			return Object.fromEntries(
				(schema.required ?? []).map(key => [key, sample(schema.properties?.[key] ?? {}, known, key)]),
			);
		case "array":
			return Array.from({ length: schema.minItems ?? 0 }, () => sample(schema.items ?? {}, known));
		case "boolean":
			return true;
		case "integer":
		case "number":
			return schema.exclusiveMinimum !== undefined ? schema.exclusiveMinimum + 1 : (schema.minimum ?? 1);
		case "null":
			return null;
		default: {
			const unique = crypto.randomUUID();
			const candidates = [
				{ date: "2026-01-01", "date-time": "2026-01-01T00:00:00.000Z", email: `${unique}@example.test` }[
					schema.format ?? ""
				],
				{ uri: `https://${unique}.test/sample`, uuid: unique }[schema.format ?? ""],
				...TEXTS,
				unique,
				"x".repeat(schema.minLength ?? 0),
			];
			const valid = candidates.find(
				text => text !== undefined && !schemaProblems({ ...schema, type: "string" }, text).length,
			);
			if (valid === undefined) throw new Error(`Pass a value for "${name}": ${JSON.stringify(schema)}`);
			return valid;
		}
	}
}
