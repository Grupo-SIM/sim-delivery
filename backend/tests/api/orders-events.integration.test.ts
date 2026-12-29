import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Api, type Caller, startApi } from "../support/api";
import { listen } from "../support/events";
import * as create from "../support/factories";
import { newBuyer, openShop, type Shop } from "../support/shop";
import { useSimIntPay } from "../support/simintpay";

let api: Api;
beforeAll(async () => {
	api = await startApi();
	useSimIntPay(api);
}, 90_000);
const open: ReturnType<typeof listen>[] = [];
afterAll(async () => {
	await Promise.all(open.map(({ close }) => close()));
	await api?.stop();
});

const events = "GET /orders/events";

async function subscribe({ call }: Pick<Caller, "call">, unitId?: string) {
	const { response, status } = await call(events, { query: { unitId } });
	if (status !== 200) throw new Error(`The board was refused: ${status}`);
	const board = listen(response);
	open.push(board);
	const units = () => board.received.map(({ data }) => data.unitId);
	return {
		...board,
		units,
		waitForUnit: (id: string) => board.waitFor(id, ({ data }) => data.unitId === id),
	};
}
const buy = async (shop: Shop) => {
	const { body, status } = await (await newBuyer(api)).call("POST /orders", { body: shop.body() });
	if (status !== 200) throw new Error(`The order was refused: ${status}`);
	return body.id as string;
};

test("the board hears of each new or changed order of the store, never of another company", async () => {
	const other = await create.company();
	const [shop, neighbor, foreign] = [
		await openShop(api.company),
		await openShop(api.company),
		await openShop(other),
	];
	const owner = await api.as("owner");
	const board = await subscribe(owner);
	// The other company sells through this same server; its event would come before the ones below.
	await buy(foreign);
	const orderId = await buy(shop);
	expect(await board.waitForUnit(shop.unit.id)).toEqual({
		data: { unitId: shop.unit.id },
		event: "orders-changed",
	});
	await buy(neighbor);
	await board.waitForUnit(neighbor.unit.id);
	await owner.call("PATCH /orders/{orderId}/status", {
		body: { cancelReason: "Teste", status: "cancelado" },
		params: { orderId },
	});
	await board.waitFor("the change", () => board.received.length === 3);
	expect(board.units()).toEqual([shop.unit.id, neighbor.unit.id, shop.unit.id]);
});

test("a board opened for one unit hears only of it, and of the end of the day", async () => {
	const [shop, neighbor] = [await openShop(api.company), await openShop(api.company)];
	const kitchen = await subscribe(await api.as("kitchen", { units: [shop.unit] }), shop.unit.id);
	await buy(neighbor);
	await buy(shop);
	await kitchen.waitForUnit(shop.unit.id);
	await (await api.as("owner")).call("POST /orders/close-day");
	await kitchen.waitForUnit("");
	expect(kitchen.units()).toEqual([shop.unit.id, ""]);
});

test("without choosing a unit, staff hear only of the assigned ones, and once of the end of the day", async () => {
	const [first, second, neighbor] = [
		await openShop(api.company),
		await openShop(api.company),
		await openShop(api.company),
	];
	const boards = await Promise.all(
		(["unitOwner", "manager", "attendant", "kitchen", "courier"] as const).map(async role => ({
			board: await subscribe(await api.as(role, { units: [first.unit, second.unit] })),
			role,
		})),
	);
	await buy(neighbor);
	await buy(first);
	await buy(second);
	await (await api.as("owner")).call("POST /orders/close-day");
	for (const { board, role } of boards) {
		await board.waitForUnit("");
		expect({ role, units: board.units() }).toEqual({ role, units: [first.unit.id, second.unit.id, ""] });
	}
});

test("whoever closes the board stops hearing, and the others go on", async () => {
	const shop = await openShop(api.company);
	const owner = await api.as("owner");
	const [closed, kept] = [await subscribe(owner, shop.unit.id), await subscribe(owner, shop.unit.id)];
	await closed.close();
	await buy(shop);
	await kept.waitForUnit(shop.unit.id);
	expect(closed.received).toEqual([]);
});

test("the board opens at once, without waiting for an order", async () => {
	// The screen reloads when the board opens, to recover what changed while the connection was down.
	const opened = await (await api.as("owner")).call(events);
	const reader = opened.response.body!.getReader();
	const first = await Promise.race([reader.read(), Bun.sleep(5_000)]);
	await reader.cancel();
	expect(new TextDecoder().decode(first?.value)).toStartWith(":");
}, 40_000);

test("a unit not assigned, another company, a customer or nobody signed in is refused", async () => {
	const [shop, neighbor] = [await openShop(api.company), await openShop(api.company)];
	const query = { unitId: neighbor.unit.id };
	const statusOf = async ({ call }: Pick<Caller, "call">) => (await call(events, { query })).status;
	for (const role of ["manager", "kitchen", "courier"] as const)
		expect(await statusOf(await api.as(role, { units: [shop.unit] }))).toBe(403);
	const outsider = await create.staff(await create.company(), "owner");
	expect(await statusOf(await api.signIn(outsider.email))).toBe(403);
	expect(await statusOf(await newBuyer(api))).toBe(403);
	expect(await statusOf(api.visitor)).toBe(401);
});
