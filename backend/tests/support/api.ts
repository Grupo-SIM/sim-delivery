import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Role } from "../../src/shared/permissions";
import * as create from "./factories";
import { PASSWORD, prisma } from "./factories";
import { type Schema, schemaProblems } from "./schema";
import { cookies, startBackend } from "./server";

interface Operation {
	parameters?: { in: string; name: string; required?: boolean; schema: Schema }[];
	requestBody?: { content: Record<string, { schema: Schema }> };
	responses?: Record<string, { content?: Record<string, { schema: Schema }> }>;
}
interface Contract {
	paths: Record<string, Record<string, Operation>>;
}

export interface CallOptions {
	/** Sent as JSON, except `FormData` and text, which go as they are. */
	body?: unknown;
	headers?: Record<string, string>;
	params?: Record<string, string>;
	query?: Record<string, string | number | boolean | undefined>;
	/** False for a call that proves nothing about the route itself, such as the permission matrix. */
	record?: boolean;
}

/** Name of an operation everywhere in the tests: method and OpenAPI path, without the last slash. */
export const operationName = (method: string, path: string) =>
	`${method.toUpperCase()} ${path.replace(/(?<=.)\/$/, "")}`;

type StaffRole = Exclude<Role, "customer">;

/**
 * One server of one company, called over HTTP like the screens do. Close it with `stop()`, which also hands over the
 * operations the file exercised (see `scripts/testing/operations.ts`).
 *
 * Every 2xx answer is checked against the published contract, so a test only asserts what the rule is about.
 */
export async function startApi({
	company: data,
	variables,
}: {
	company?: Parameters<typeof create.company>[0];
	variables?: Record<string, string>;
} = {}) {
	const slug = `empresa-${randomUUID().slice(0, 8)}`;
	const origin = `https://${slug}.test`;
	const company = await create.company({
		apiUrl: `https://api.${slug}.test`,
		siteUrl: origin,
		slug,
		...data,
	});
	const backend = await startBackend({ COMPANY_SLUG: company.slug, ...variables });
	const contract = (await (await backend.fetch("/docs/json")).json()) as Contract;
	const operations = new Map(
		Object.entries(contract.paths).flatMap(([path, methods]) =>
			Object.entries(methods).map(([method, operation]) => [operationName(method, path), operation] as const),
		),
	);
	const exercised = new Map<string, Set<"refusal" | "success">>();

	async function call(cookie: string | undefined, name: string, options: CallOptions = {}) {
		const { body, headers, params = {}, query = {}, record = true } = options;
		const operation = operations.get(name);
		if (!operation) throw new Error(`${name} is not in the contract`);
		const [method, template] = name.split(" ") as [string, string];
		const path = template.replace(/\{(\w+)\}/g, (_, key: string) => {
			if (!(key in params)) throw new Error(`${name} needs the parameter ${key}`);
			return encodeURIComponent(params[key]!);
		});
		const search = new URLSearchParams(
			Object.entries(query).flatMap(([key, value]) =>
				value === undefined ? [] : [[key, String(value)] as [string, string]],
			),
		);
		const asIs = body instanceof FormData || typeof body === "string";
		const response = await backend.fetch(`${path}${search.size ? `?${search}` : ""}`, {
			body: body === undefined ? undefined : asIs ? body : JSON.stringify(body),
			headers: { origin: company.siteUrl!, ...(cookie ? { cookie } : {}), ...headers },
			method,
		});
		const { status } = response;
		const kind = status < 400 ? "success" : status < 500 ? "refusal" : undefined;
		if (record && kind) exercised.set(name, (exercised.get(name) ?? new Set()).add(kind));

		const type = response.headers.get("content-type") ?? "";
		// Anything else, such as a file or a stream of events, is left unread in `response`.
		const content = type.includes("json")
			? await response.json()
			: type.startsWith("text/plain")
				? await response.text()
				: undefined;
		const schema = operation.responses?.[String(status)]?.content?.["application/json"]?.schema;
		if (kind === "success" && schema) {
			const problems = schemaProblems(schema, content);
			if (problems.length) throw new Error(`${name} left the contract:\n  ${problems.join("\n  ")}`);
		}
		// biome-ignore lint/suspicious/noExplicitAny: the contract was checked above; tests assert only what matters.
		return { body: content as any, response, status };
	}

	const caller = (cookie?: string) => ({
		call: (name: string, options?: CallOptions) => call(cookie, name, options),
		cookie,
	});

	/** Session obtained by a real login. */
	async function signIn(email: string, password = PASSWORD) {
		const response = await backend.fetch("/auth/sign-in/email", {
			body: JSON.stringify({ email, password }),
			headers: { origin: company.siteUrl! },
			method: "POST",
		});
		if (!response.ok) throw new Error(`Could not sign in as ${email}: ${response.status}`);
		return caller(cookies(response));
	}

	return {
		/** Signs in a new panel account. `units` are the assigned ones. */
		as: async (role: StaffRole, options: Parameters<typeof create.staff>[2] = {}) => {
			const user = await create.staff(role === "superAdmin" ? null : company, role, options);
			return { ...(await signIn(user.email)), user };
		},
		/** Signs in a new customer of the company. */
		asCustomer: async (options: Parameters<typeof create.customer>[1] = {}) => {
			const customer = await create.customer(company, options);
			return { ...(await signIn(customer.user.email)), customer, user: customer.user };
		},
		backend,
		company,
		operations,
		signIn,
		stop: async () => {
			await backend.stop();
			const directory = process.env.TEST_OPERATIONS_DIR;
			if (directory) {
				await mkdir(directory, { recursive: true });
				await writeFile(
					join(directory, `${randomUUID()}.json`),
					JSON.stringify({
						exercised: Object.fromEntries([...exercised].map(([name, kinds]) => [name, [...kinds]])),
						operations: [...operations.keys()],
					}),
				);
			}
			await prisma.$disconnect();
		},
		/** Nobody signed in. */
		visitor: caller(),
	};
}

export type Api = Awaited<ReturnType<typeof startApi>>;
export type Caller = Api["visitor"];
