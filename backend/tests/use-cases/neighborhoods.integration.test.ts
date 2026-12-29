import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	CreateNeighborhood,
	DeleteNeighborhood,
	ListNeighborhoods,
	SuggestNeighborhoodZipCode,
	UpdateNeighborhood,
} from "../../src/modules/neighborhoods/useCases";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

let city: string;
let company: Awaited<ReturnType<typeof create.company>>;
let other: typeof company;
let unit: Awaited<ReturnType<typeof create.unit>>;
beforeEach(async () => {
	// The catalog is shared by every company, so each scenario gets a city of its own.
	city = `Cidade ${crypto.randomUUID()}`;
	company = await create.company();
	other = await create.company();
	unit = await create.unit(company, { city, state: "PE" });
});

const neighborhood = (
	name: string,
	data: { city?: string; zipCodeEnd?: string; zipCodeStart?: string } = {},
) => prisma.neighborhood.create({ data: { city, name, state: "PE", ...data } });
const serve = (unitId: string, neighborhoodId: string) =>
	prisma.unitNeighborhood.create({ data: { fee: 500, neighborhoodId, unitId } });
const find = (id: string) => prisma.neighborhood.findUnique({ where: { id } });

describe("registering a neighborhood", () => {
	const useCase = new CreateNeighborhood(prisma);

	test("it goes to the city of the company's units", async () => {
		const created = await useCase.execute(company.id, {
			name: "Boa Vista",
			zipCodeEnd: "50099999",
			zipCodeStart: "50050000",
		});
		expect(await find(created.id)).toMatchObject({
			city,
			name: "Boa Vista",
			state: "PE",
			zipCodeEnd: "50099999",
			zipCodeStart: "50050000",
		});
		expect(await useCase.execute(company.id, { name: "Sem CEP" })).toMatchObject({
			zipCodeEnd: null,
			zipCodeStart: null,
		});
	});

	test("the requested city is used only when the company has a unit there", async () => {
		const second = `Outra ${city}`;
		await create.unit(company, { city: second, state: "PB" });
		expect(await useCase.execute(company.id, { city: second, name: "Centro", state: "PB" })).toMatchObject({
			city: second,
			state: "PB",
		});
		// Same city name in another state is another city.
		await create.unit(company, { city, state: "PB" });
		expect(await useCase.execute(company.id, { city, name: "Pina", state: "PB" })).toMatchObject({
			city,
			state: "PB",
		});
	});

	test("without a city of its own it goes to the one of the oldest unit, even after that unit is edited", async () => {
		await create.unit(company, { city: `A ${city}`, state: "PB" });
		await prisma.unit.update({ data: { deliveryFee: 1 }, where: { id: unit.id } });
		for (const place of [{}, { city: "São Paulo", state: "SP" }])
			expect(await useCase.execute(company.id, { ...place, name: "Centro" })).toMatchObject({
				city,
				state: "PE",
			});
	});

	test("the same name in the city returns the existing one, even written differently", async () => {
		const existing = await neighborhood("Boa Vista");
		await create.unit(other, { city, state: "PE" });
		expect(await useCase.execute(other.id, { name: "boa-vísta" })).toEqual(existing);
		expect(await prisma.neighborhood.count({ where: { city } })).toBe(1);
	});

	test("an invalid CEP range, a company without a city and no company are refused", async () => {
		const homeless = await create.company();
		await create.unit(homeless, { city: null });
		const name = "Boa Vista";
		await expect(
			useCase.execute(company.id, { name, zipCodeEnd: "50000000", zipCodeStart: "50000001" }),
		).rejects.toMatchObject({ message: "INVALID_ZIP_CODE_RANGE" });
		await expect(useCase.execute(company.id, { name, zipCodeStart: "50000001" })).rejects.toMatchObject({
			message: "INVALID_ZIP_CODE_RANGE",
		});
		await expect(useCase.execute(homeless.id, { name })).rejects.toMatchObject({
			message: "NO_COMPANY_CITY",
		});
		await expect(useCase.execute(null, { name })).rejects.toMatchObject({ message: "NO_COMPANY" });
		expect(await prisma.neighborhood.count({ where: { city } })).toBe(0);
	});
});

test("a company lists the neighborhoods of its cities and the ones it already serves", async () => {
	const far = `Longe ${city}`;
	const [b, a] = [await neighborhood("B"), await neighborhood("A")];
	const linked = await neighborhood("C", { city: far });
	await neighborhood("D", { city: far });
	await serve(unit.id, linked.id);
	const useCase = new ListNeighborhoods(prisma);
	expect(await useCase.execute(company.id)).toEqual([a, b, linked]);
	expect(await useCase.execute(other.id)).toEqual([]);
	await expect(useCase.execute(null)).rejects.toMatchObject({ message: "NO_COMPANY" });
});

describe("changing the shared catalog", () => {
	const update = new UpdateNeighborhood(prisma);
	const remove = new DeleteNeighborhood(prisma);

	test("the company edits and deletes what only its units serve", async () => {
		const existing = await neighborhood("Boa Vista", { zipCodeEnd: "50099999", zipCodeStart: "50050000" });
		await serve(unit.id, existing.id);
		await update.execute(company.id, existing.id, { name: "Boa Vista Nova", zipCodeEnd: "50080000" });
		expect(await find(existing.id)).toMatchObject({
			name: "Boa Vista Nova",
			zipCodeEnd: "50080000",
			zipCodeStart: "50050000",
		});
		await update.execute(company.id, existing.id, { zipCodeStart: "50060000" });
		expect(await find(existing.id)).toMatchObject({ zipCodeEnd: "50080000", zipCodeStart: "50060000" });
		await update.execute(company.id, existing.id, { zipCodeEnd: null, zipCodeStart: null });
		expect(await find(existing.id)).toMatchObject({ zipCodeEnd: null, zipCodeStart: null });
		await remove.execute(company.id, existing.id);
		expect(await find(existing.id)).toBeNull();
	});

	test("what another company serves is only changed by the platform", async () => {
		const existing = await neighborhood("Boa Vista");
		await serve((await create.unit(other, { city, state: "PE" })).id, existing.id);
		const refused = { message: "NEIGHBORHOOD_IN_USE_BY_OTHER_COMPANY" };
		await expect(update.execute(company.id, existing.id, { name: "X" })).rejects.toMatchObject(refused);
		await expect(remove.execute(company.id, existing.id)).rejects.toMatchObject(refused);
		expect(await find(existing.id)).toEqual(existing);
		await update.execute(null, existing.id, { name: "Plataforma" });
		expect(await find(existing.id)).toMatchObject({ name: "Plataforma" });
	});

	test("a neighborhood of a city without units of the company does not exist for it", async () => {
		const existing = await neighborhood("Boa Vista");
		// Same city name in another state is another city.
		await create.unit(other, { city, state: "PB" });
		const missing = { message: "NEIGHBORHOOD_NOT_FOUND" };
		await expect(remove.execute(other.id, existing.id)).rejects.toMatchObject(missing);
		await expect(update.execute(null, "missing", { name: "X" })).rejects.toMatchObject(missing);
		expect(await find(existing.id)).toEqual(existing);
	});

	test("two neighborhoods of a city never end up with the same name, nor an invalid CEP range", async () => {
		await neighborhood("Derby");
		const existing = await neighborhood("Boa Vista", { zipCodeEnd: "50099999", zipCodeStart: "50050000" });
		await expect(update.execute(company.id, existing.id, { name: "dérby" })).rejects.toMatchObject({
			message: "NEIGHBORHOOD_NAME_TAKEN",
		});
		for (const range of [{ zipCodeStart: "50100000" }, { zipCodeEnd: "50049999" }, { zipCodeEnd: null }])
			await expect(update.execute(company.id, existing.id, range)).rejects.toMatchObject({
				message: "INVALID_ZIP_CODE_RANGE",
			});
		expect(await find(existing.id)).toEqual(existing);
		// Its own name written another way is not a conflict.
		expect(await update.execute(company.id, existing.id, { name: "BOA VISTA" })).toMatchObject({
			name: "BOA VISTA",
		});
	});
});

describe("suggesting a CEP", () => {
	const useCase = new SuggestNeighborhoodZipCode(prisma);
	const network = globalThis.fetch;
	const requests: string[] = [];
	const answer = (reply: (url: string) => Response) => {
		globalThis.fetch = Object.assign(
			async (input: string | URL | Request) => {
				requests.push(decodeURIComponent(String(input)));
				return reply(String(input));
			},
			{ preconnect: network.preconnect },
		);
	};
	afterEach(() => {
		globalThis.fetch = network;
		requests.length = 0;
	});

	test("asks about the city of the company's oldest unit", async () => {
		await create.unit(company, { city: "Recente", state: "SP" });
		answer(url =>
			Response.json(url.includes("nominatim") ? [] : [{ bairro: "Boa Vista", cep: "50050-000" }]),
		);
		expect(await useCase.execute(company.id, " Boa Vista ")).toEqual({ zipCode: "50050000" });
		expect(requests[0]).toContain(`Boa Vista, ${city}, PE`);
		expect(requests[1]).toContain(`/PE/${city}/boa vista/`);
	});

	test("nothing is asked for a short name, a company without a city or no company", async () => {
		answer(() => Response.json([]));
		const homeless = await create.company();
		await create.unit(homeless, { city: null });
		expect(await useCase.execute(company.id, "Sé")).toEqual({ zipCode: null });
		expect(await useCase.execute(homeless.id, "Boa Vista")).toEqual({ zipCode: null });
		await expect(useCase.execute(null, "Boa Vista")).rejects.toMatchObject({ message: "NO_COMPANY" });
		expect(requests).toEqual([]);
	});

	test("answers that are errors or in another format suggest nothing", async () => {
		answer(() => new Response("down", { status: 503 }));
		expect(await useCase.execute(company.id, "Boa Vista")).toEqual({ zipCode: null });
		answer(() => Response.json({ error: "limit" }));
		expect(await useCase.execute(company.id, "Boa Vista")).toEqual({ zipCode: null });
		answer(() => Response.json([{ bairro: "Boa Vista", cep: "5005" }]));
		expect(await useCase.execute(company.id, "Boa Vista")).toEqual({ zipCode: null });
	});

	test("a place that is not a neighborhood, or that ViaCEP does not confirm, is skipped", async () => {
		const place = (type: string, postcode: string, category = "place") => ({
			address: { postcode },
			category,
			type,
		});
		answer(url => {
			if (url.includes("nominatim"))
				return Response.json([
					place("city", "50000001"),
					place("suburb", "50000002", "highway"),
					place("suburb", "500"),
					{ category: "place" },
					place("suburb", "50000003"),
					place("quarter", "50000004"),
				]);
			if (url.includes("50000003")) return new Response(null, { status: 500 });
			if (url.includes("50000004")) throw new Error("offline");
			return Response.json([]);
		});
		expect(await useCase.execute(company.id, "Boa Vista")).toEqual({ zipCode: null });
		expect(requests.filter(url => /ws\/\d/.test(url))).toHaveLength(2);
	});
});
