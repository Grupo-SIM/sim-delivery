import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { prisma } from "../support/factories";
import { ids, listed, type Panel, startPanel } from "../support/panel";

let panel: Panel;
/** Unit of the other company, in the same city as the ones of the panel (Recife). */
let neighbor: { id: string };
beforeAll(async () => {
	panel = await startPanel();
	neighbor = panel.foreignUnit;
}, 90_000);
afterAll(() => panel?.stop());

let sequence = 0;
/** Neighborhood of the shared catalog, in the city of the company unless told otherwise. */
const place = (data: { city?: string; name?: string; zipCodeEnd?: string; zipCodeStart?: string } = {}) =>
	prisma.neighborhood.create({
		data: { city: "Recife", name: `Bairro ${++sequence}`, state: "PE", ...data },
	});
const serve = (unit: { id: string }, neighborhood: { id: string }) =>
	prisma.unitNeighborhood.create({ data: { fee: 500, neighborhoodId: neighborhood.id, unitId: unit.id } });
const stored = (id: string) => prisma.neighborhood.findUnique({ where: { id } });
const refusal = (error: string, status: number) => ({ body: { error }, status });

describe("GET /neighborhoods", () => {
	const list = "GET /neighborhoods";

	test("shows the city of the units by name, and what a unit already serves elsewhere", async () => {
		const { manager, unit } = panel;
		const [last, first] = [await place({ name: "Torre" }), await place({ name: "Aflitos" })];
		const [served, strange] = [
			await place({ city: "Olinda", name: "Bonsucesso" }),
			await place({ city: "Caruaru" }),
		];
		await serve(unit, served);
		const { body, status } = await manager.call(list);
		expect(status).toBe(200);
		expect(listed(body, last, first, served, strange)).toEqual(ids(first, served, last));
	});

	test("nobody signed in and customers are refused", async () => {
		expect(await panel.statuses(list, {}, panel.customer)).toEqual([401, 403]);
	});
});

describe("GET /neighborhoods/zip-code", () => {
	const suggest = "GET /neighborhoods/zip-code";

	test("suggests the CEP that both services agree on", async () => {
		const { outside } = panel.api.backend;
		outside.reply = ({ path }) =>
			path.includes("nominatim")
				? [{ address: { postcode: "52050-000" }, category: "place", type: "suburb" }]
				: { bairro: "Graças", cep: "52050-000" };
		const { body, status } = await panel.manager.call(suggest, { query: { name: "Gracas" } });
		expect({ body, status }).toEqual({ body: { zipCode: "52050000" }, status: 200 });
		expect(outside.requests.find(({ path }) => path.includes("nominatim"))?.query.q).toBe(
			"Gracas, Recife, PE",
		);
	});

	test("suggests nothing while the services are down", async () => {
		panel.api.backend.outside.reply = () => undefined;
		const { body, status } = await panel.manager.call(suggest, { query: { name: "Espinheiro" } });
		expect({ body, status }).toEqual({ body: { zipCode: null }, status: 200 });
	});

	test("without a name or permission nothing is asked", async () => {
		const { attendant, manager, statuses } = panel;
		const { requests } = panel.api.backend.outside;
		const before = requests.length;
		expect((await manager.call(suggest)).status).toBe(422);
		expect(await statuses(suggest, { query: { name: "Derby" } }, attendant)).toEqual([401, 403]);
		expect(requests).toHaveLength(before);
	});
});

describe("POST /neighborhoods", () => {
	const add = "POST /neighborhoods";

	test("a manager registers it once in the city of the company", async () => {
		const { manager } = panel;
		const body = { name: "São José", zipCodeEnd: "50029999", zipCodeStart: "50020000" };
		const answer = await manager.call(add, { body });
		expect(answer).toMatchObject({ body: { ...body, city: "Recife", state: "PE" }, status: 200 });
		expect(await stored(answer.body.id)).toMatchObject({ ...body, city: "Recife", state: "PE" });
		expect((await manager.call(add, { body: { name: "SAO  JOSE" } })).body.id).toBe(answer.body.id);
		expect(
			await prisma.neighborhood.count({ where: { name: { contains: "jos", mode: "insensitive" } } }),
		).toBe(1);
	});

	test("an invalid name or CEP range, or a refused person saves nothing", async () => {
		const { attendant, manager, statuses } = panel;
		const before = await prisma.neighborhood.count();
		const name = "Inválido";
		for (const body of [{ name: "" }, { name, zipCodeStart: "50020-000" }])
			expect((await manager.call(add, { body })).status).toBe(422);
		const inverted = { name, zipCodeEnd: "50020000", zipCodeStart: "50029999" };
		for (const body of [inverted, { name, zipCodeStart: "50020000" }])
			expect(await manager.call(add, { body })).toMatchObject(refusal("INVALID_ZIP_CODE_RANGE", 400));
		expect(await statuses(add, { body: { name } }, attendant)).toEqual([401, 403]);
		expect(await prisma.neighborhood.count()).toBe(before);
	});
});

describe("PATCH /neighborhoods/{neighborhoodId}", () => {
	const edit = "PATCH /neighborhoods/{neighborhoodId}";
	const on = ({ id: neighborhoodId }: { id: string }, body: object) => ({ body, params: { neighborhoodId } });

	test("changes what only the own units serve", async () => {
		const { manager, unit } = panel;
		const own = await place({ zipCodeEnd: "50009999", zipCodeStart: "50000000" });
		await serve(unit, own);
		const body = { name: "Casa Amarela", zipCodeEnd: null, zipCodeStart: null };
		expect(await manager.call(edit, on(own, body))).toMatchObject({ body, status: 200 });
		expect(await stored(own.id)).toMatchObject({ ...body, city: "Recife" });
	});

	test("what another company serves, another city, a taken name or a refused person changes nothing", async () => {
		const { attendant, manager, statuses } = panel;
		const [own, taken, shared, strange] = [
			await place(),
			await place(),
			await place(),
			await place({ city: "Natal" }),
		];
		await serve(neighbor, shared);
		const body = { name: "Trocado" };
		expect(await manager.call(edit, on(shared, body))).toMatchObject(
			refusal("NEIGHBORHOOD_IN_USE_BY_OTHER_COMPANY", 409),
		);
		expect(await manager.call(edit, on(strange, body))).toMatchObject(refusal("NEIGHBORHOOD_NOT_FOUND", 404));
		expect(await manager.call(edit, on(own, { name: taken.name.toUpperCase() }))).toMatchObject(
			refusal("NEIGHBORHOOD_NAME_TAKEN", 409),
		);
		expect((await manager.call(edit, on(own, { name: "" }))).status).toBe(422);
		expect(await manager.call(edit, on(own, { zipCodeStart: "50000000" }))).toMatchObject(
			refusal("INVALID_ZIP_CODE_RANGE", 400),
		);
		expect(await statuses(edit, on(own, body), attendant)).toEqual([401, 403]);
		for (const row of [own, shared, strange]) expect(await stored(row.id)).toEqual(row);
	});
});

describe("DELETE /neighborhoods/{neighborhoodId}", () => {
	const remove = "DELETE /neighborhoods/{neighborhoodId}";
	const on = ({ id: neighborhoodId }: { id: string }) => ({ params: { neighborhoodId } });

	test("removes it from the catalog and from the own units", async () => {
		const { manager, unit } = panel;
		const own = await place();
		await serve(unit, own);
		expect((await manager.call(remove, on(own))).status).toBe(200);
		expect(await stored(own.id)).toBeNull();
		expect(await prisma.unitNeighborhood.count({ where: { neighborhoodId: own.id } })).toBe(0);
	});

	test("what another company serves, another city or a refused person removes nothing", async () => {
		const { attendant, manager, statuses } = panel;
		const [own, shared, strange] = [await place(), await place(), await place({ city: "Natal" })];
		await serve(neighbor, shared);
		expect(await manager.call(remove, on(shared))).toMatchObject(
			refusal("NEIGHBORHOOD_IN_USE_BY_OTHER_COMPANY", 409),
		);
		expect(await manager.call(remove, on(strange))).toMatchObject(refusal("NEIGHBORHOOD_NOT_FOUND", 404));
		expect(await statuses(remove, on(own), attendant)).toEqual([401, 403]);
		for (const row of [own, shared, strange]) expect(await stored(row.id)).toEqual(row);
	});
});
