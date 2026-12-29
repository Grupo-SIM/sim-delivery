import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { Request, Route } from "@playwright/test";
import { contractProblems, findOperation, isKnownOperation, queryProblems, trimPath } from "./contract";
import { type ApiRequest, type Context, type Domain, type Handler, Reply, type Scenario } from "./domain";

type AnyDomain = Domain<unknown>;

async function loadDomains() {
	const folder = join(import.meta.dirname, "domains");
	const files = readdirSync(folder).filter(file => file.endsWith(".ts"));
	const domains = await Promise.all(
		files.map(async file => ((await import(join(folder, file))) as { default: AnyDomain }).default),
	);
	const owners = new Map<string, AnyDomain>();
	for (const domain of domains)
		for (const key of Object.keys(domain.handlers)) {
			if (!isKnownOperation(key)) throw new Error(`${domain.name}: the API has no operation "${key}"`);
			const owner = owners.get(key);
			if (owner) throw new Error(`"${key}" is answered by both ${owner.name} and ${domain.name}`);
			owners.set(key, domain);
		}
	return owners;
}
let loading: ReturnType<typeof loadDomains> | undefined;

export interface ApiCall extends ApiRequest {
	/** The operation: `PATCH /coupons/{couponId}`. */
	key: string;
	method: string;
	path: string;
	status?: number | "offline";
}

interface Fault {
	/** The operation, or "*" for all. */
	key: string;
	outcome: Reply | "offline";
	times: number;
}

/** Operations a customer reaches: the store must always name its own company in them. */
const STORE_PATHS = /^\/(?:customers\/me|orders|payments|public)(?:\/|$)/;

function requestBody(request: Request): unknown {
	const type = request.headers()["content-type"] ?? "";
	if (!type.includes("json")) return request.postData() ?? undefined;
	return request.postData() ? request.postDataJSON() : undefined;
}

export async function createApi(scenario: Scenario, latencyMs: number) {
	loading ??= loadDomains();
	const owners = await loading;
	const calls: ApiCall[] = [];
	const faults: Fault[] = [];
	const holds = new Map<string, Promise<void>>();
	const overrides = new Map<string, Handler<undefined>>();
	const problems: string[] = [];
	const releases = new Set<() => void>();
	const states = new Map<AnyDomain, unknown>();

	const context: Context = {
		scenario,
		state: <State>(domain: Domain<State>) => {
			const key = domain as AnyDomain;
			if (!states.has(key)) states.set(key, domain.seed(context));
			return states.get(key) as State;
		},
	};

	function known(key: string) {
		if (key !== "*" && !isKnownOperation(key)) throw new Error(`The API has no operation "${key}"`);
	}

	async function run(call: ApiCall): Promise<Reply> {
		const domain = owners.get(call.key);
		const override = overrides.get(call.key);
		if (!override && !domain) {
			problems.push(`Unexpected request: ${call.method} ${call.path} (no handler for "${call.key}")`);
			return new Reply(404, { error: "UNEXPECTED" });
		}
		try {
			const result = await (override
				? override(call, undefined, context)
				: domain!.handlers[call.key]!(call, context.state(domain!), context));
			return result instanceof Reply ? result : new Reply(200, result);
		} catch (error) {
			if (error instanceof Reply) return error;
			problems.push(`The simulated "${call.key}" failed: ${error}`);
			return new Reply(500, { error: "SIMULATION_FAILED" });
		}
	}

	async function answer(route: Route, url: URL, headers: Record<string, string>) {
		const request = route.request();
		const method = request.method();
		const path = trimPath(url.pathname);
		const found = findOperation(method, path);
		if (!found) {
			problems.push(`Unexpected request: ${method} ${url.pathname}${url.search}`);
			return route.fulfill({ headers, json: { error: "UNEXPECTED" }, status: 404 });
		}
		const { operation, params } = found;
		const { key, schemas } = operation;
		const call: ApiCall = { body: requestBody(request), key, method, params, path, query: url.searchParams };
		calls.push(call);

		const isJson = (request.headers()["content-type"] ?? "").includes("json");
		const sent = [
			...queryProblems(schemas.query, call.query).map(problem => `query ${problem}`),
			...(isJson || call.body === undefined ? contractProblems(schemas.body, call.body) : []),
		];
		const slug =
			call.query.get("slug") ?? (STORE_PATHS.test(path) ? (call.body as { slug?: string })?.slug : null);
		if (slug !== null && slug !== undefined && slug !== scenario.company.slug)
			sent.push(`slug: "${slug}" is not the company of the page`);
		problems.push(...sent.map(problem => `${key} was sent ${problem}`));

		if (latencyMs) await new Promise(resolve => setTimeout(resolve, latencyMs));
		await (holds.get(key) ?? holds.get("*"));

		const fault = faults.findLast(each => (each.key === key || each.key === "*") && each.times > 0);
		if (fault) fault.times--;
		if (fault?.outcome === "offline") {
			call.status = "offline";
			return route.abort();
		}

		const result = fault ? (fault.outcome as Reply) : await run(call);
		// The same conversion the network applies: undefined fields disappear and dates become text.
		const body = result.body === undefined ? undefined : JSON.parse(JSON.stringify(result.body));
		call.status = result.status;
		if (!result.contentType && (result.status < 300 || schemas.response(result.status)) && !fault)
			problems.push(
				...contractProblems(schemas.response(result.status), body).map(
					problem => `${key} was answered ${result.status} with ${problem}`,
				),
			);
		return route.fulfill({
			body: result.contentType
				? (result.body as string | Buffer)
				: body === undefined
					? ""
					: JSON.stringify(body),
			contentType: result.contentType ?? "application/json",
			headers,
			status: result.status,
		});
	}

	return {
		answer,
		/** Every call so far, in order, with what was sent and the status answered. */
		calls,
		/** Calls of one operation. */
		callsTo: (key: string) => {
			known(key);
			return calls.filter(call => call.key === key);
		},
		/** Makes an operation ("*" for all) fail; `times` limits it. Returns a function that ends the failure. */
		fail: (
			key: string,
			outcome: number | Reply | "offline",
			{ times = Number.POSITIVE_INFINITY }: { times?: number } = {},
		) => {
			known(key);
			const fault: Fault = {
				key,
				outcome: typeof outcome === "number" ? new Reply(outcome, { error: "UNAVAILABLE" }) : outcome,
				times,
			};
			faults.push(fault);
			return () => {
				fault.times = 0;
			};
		},
		/** Keeps an operation ("*" for all) waiting, to look at the loading state. Returns the function that frees it. */
		hold: (key: string) => {
			known(key);
			const { promise, resolve } = Promise.withResolvers<void>();
			holds.set(key, promise);
			const release = () => {
				if (holds.get(key) === promise) holds.delete(key);
				releases.delete(release);
				resolve();
			};
			releases.add(release);
			return release;
		},
		/** Replaces the answer of an operation in this test only. */
		override: (key: string, handler: Handler<undefined>) => {
			known(key);
			overrides.set(key, handler);
		},
		problems,
		releaseAll: () => {
			for (const release of releases) release();
		},
		state: context.state,
	};
}

export type Api = Awaited<ReturnType<typeof createApi>>;
