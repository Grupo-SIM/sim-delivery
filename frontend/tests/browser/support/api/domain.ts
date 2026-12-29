import type { Company } from "../company";

export type Role =
	| "attendant"
	| "courier"
	| "customer"
	| "kitchen"
	| "manager"
	| "owner"
	| "superAdmin"
	| "unitOwner"
	| "visitor";

export interface Scenario {
	/** Slugs of the units the account may see; only different from `units` for roles restricted to units. */
	assignedUnits: string[];
	company: Company;
	role: Role;
	/** Slugs of the units of the company. */
	units: string[];
}

export interface Context {
	scenario: Scenario;
	/** State of a domain in this app, seeded on first use. Change it freely: the next answer shows it. */
	state: <State>(domain: Domain<State>) => State;
}

export interface ApiRequest {
	// biome-ignore lint/suspicious/noExplicitAny: already checked against the contract; handlers only pick fields.
	body: any;
	params: Record<string, string>;
	query: URLSearchParams;
}

export class Reply {
	constructor(
		readonly status: number,
		readonly body?: unknown,
		readonly contentType?: string,
	) {}
}

/** An answer other than 200, or not JSON. */
export const reply = (status: number, body?: unknown, contentType?: string) =>
	new Reply(status, body, contentType);
/** An error with the body of the API: `{ error: "CODE_TAKEN" }`. */
export const refuse = (status: number, error: string) => new Reply(status, { error });

/** Returns the JSON of a 200, or a `reply`. */
export type Handler<State> = (request: ApiRequest, state: State, context: Context) => unknown;

export interface Domain<State> {
	/** By operation, as in the OpenAPI document and without a trailing slash: `PATCH /coupons/{couponId}`. */
	handlers: Record<string, Handler<State>>;
	name: string;
	seed: (context: Context) => State;
}

/**
 * One slice of the simulated API. Every file of `domains/` that default-exports one is registered by itself, so adding
 * a domain never touches a shared file.
 */
export const defineDomain = <State>(
	name: string,
	seed: (context: Context) => State,
	handlers: Record<string, Handler<State>>,
): Domain<State> => ({ handlers, name, seed });

/**
 * A generated type as it travels in JSON: dates are text. The generated types also accept text for every integer, which
 * the API never answers.
 */
export type Wire<Type> = [Extract<Type, Date>] extends [never]
	? Type extends (infer Item)[]
		? Wire<Item>[]
		: Type extends object
			? { [Key in keyof Type]: Wire<Type[Key]> }
			: [Extract<Type, number>] extends [never]
				? Type
				: Exclude<Type, string>
	: string | Extract<Type, null | undefined>;

let lastId = 0;
/** Id of a record created during a test. */
export const newId = (prefix: string) => `${prefix}-new-${++lastId}`;

/** Record of the list, or the 404 of the API. */
export function findOr404<Item extends { id: string }>(items: Item[], id: string, error: string): Item {
	const item = items.find(each => each.id === id);
	if (!item) throw refuse(404, error);
	return item;
}

export function removeById(items: { id: string }[], id: string) {
	const index = items.findIndex(each => each.id === id);
	if (index >= 0) items.splice(index, 1);
}
