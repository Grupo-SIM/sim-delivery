import { type Api, type Caller, type CallOptions, startApi } from "./api";
import * as create from "./factories";

/**
 * A company with two units, seen by its owner and by staff assigned only to the first one (`unit`), next to another
 * company. It is what every suite of the panel needs to prove who reaches what.
 */
export async function startPanel(options: Parameters<typeof startApi>[0] = {}) {
	const api: Api = await startApi(options);
	const { company, visitor } = api;
	const foreign = await create.company();
	const [unit, otherUnit, foreignUnit] = await Promise.all([
		create.unit(company),
		create.unit(company),
		create.unit(foreign),
	]);
	const units = [unit];
	const [owner, manager, attendant, courier, customer] = await Promise.all([
		api.as("owner"),
		api.as("manager", { units }),
		api.as("attendant", { units }),
		api.as("courier", { units }),
		api.asCustomer(),
	]);
	return {
		api,
		attendant,
		company,
		courier,
		customer,
		foreign,
		foreignUnit,
		manager,
		otherUnit,
		owner,
		/** What nobody signed in and each other caller get for the same request. */
		statuses: (name: string, request: CallOptions, ...callers: Caller[]) =>
			Promise.all([visitor, ...callers].map(async caller => (await caller.call(name, request)).status)),
		stop: api.stop,
		unit,
		visitor,
	};
}

export type Panel = Awaited<ReturnType<typeof startPanel>>;

/** The ones among `rows` that appear in a listing, in the order they were answered. */
export const listed = (body: { id: string }[], ...rows: { id: string }[]) =>
	body.map(({ id }) => id).filter(id => rows.some(row => row.id === id));

export const ids = (...rows: { id: string }[]) => rows.map(({ id }) => id);
