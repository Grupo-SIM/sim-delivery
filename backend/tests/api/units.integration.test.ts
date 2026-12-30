import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as create from "../support/factories";
import { cnpj, prisma } from "../support/factories";
import { ids, listed, type Panel, startPanel } from "../support/panel";

let panel: Panel;
beforeAll(async () => {
	panel = await startPanel();
}, 90_000);
afterAll(() => panel?.stop());

const stored = (id: string) => prisma.unit.findUnique({ where: { id } });
const missing = { body: { error: "UNIT_NOT_FOUND" }, status: 404 };
const of = ({ id: unitId }: { id: string }, body?: object) => ({ body, params: { unitId } });

describe("GET /units", () => {
	const list = "GET /units";

	test("the owner sees the units of the company, what each one misses and no secret", async () => {
		const { company, foreignUnit, otherUnit, owner, unit } = panel;
		const incomplete = await create.unit(company, {
			cnpj: null,
			isOpenManual: false,
			metaCapiToken: "encrypted-token",
		});
		const { body, status } = await owner.call(list);
		expect(status).toBe(200);
		expect(listed(body, unit, otherUnit, incomplete, foreignUnit).sort()).toEqual(
			ids(unit, otherUnit, incomplete).sort(),
		);
		const find = ({ id }: { id: string }) => body.find((row: { id: string }) => row.id === id);
		expect(find(unit)).toMatchObject({ hasMetaCapiToken: false, incomplete: false, isOpenNow: true });
		expect(find(incomplete)).toMatchObject({ hasMetaCapiToken: true, incomplete: true, isOpenNow: false });
		expect(JSON.stringify(body)).not.toContain("encrypted-token");
	});

	test("inactive units come first, then the oldest", async () => {
		const { company, owner } = panel;
		const paused = await create.unit(company, { active: false });
		const { body } = await owner.call(list);
		const position = (id: string) => body.findIndex((row: { id: string }) => row.id === id);
		expect(position(paused.id)).toBeLessThan(position(panel.unit.id));
	});

	test("a manager sees only the assigned units", async () => {
		const { body } = await panel.manager.call(list);
		expect(body.map(({ id }: { id: string }) => id)).toEqual([panel.unit.id]);
	});

	test("nobody signed in and customers are refused", async () => {
		expect(await panel.statuses(list, {}, panel.customer)).toEqual([401, 403]);
	});
});

describe("POST /units", () => {
	const add = "POST /units";

	test("the owner opens a unit in the own company, and its Meta token is never answered", async () => {
		const { company, owner } = panel;
		const body = {
			city: "Olinda",
			cnpj: cnpj(),
			deliveryFee: 700,
			deliveryMethods: ["delivery"],
			metaCapiToken: "meta-secret",
			name: `Loja ${crypto.randomUUID()}`,
			state: "PE",
		};
		const answer = await owner.call(add, { body });
		const { metaCapiToken, ...shown } = body;
		expect(answer).toMatchObject({ body: { ...shown, active: true, hasMetaCapiToken: true }, status: 200 });
		expect(answer.body).not.toHaveProperty("metaCapiToken");
		const saved = await stored(answer.body.id);
		expect(saved).toMatchObject({ ...shown, companyId: company.id });
		expect(saved?.metaCapiToken).not.toContain(metaCapiToken);
	});

	test("a repeated unit name and an invalid time zone are refused with their own code", async () => {
		const { owner } = panel;
		const name = `Loja ${crypto.randomUUID()}`;
		const first = await owner.call(add, { body: { name } });
		expect(first.status).toBe(200);
		expect(await owner.call(add, { body: { name } })).toMatchObject({
			body: { error: "UNIT_NAME_TAKEN" },
			status: 409,
		});
		expect(await owner.call(add, { body: { name: "Fuso", timeZone: "Mars/Olympus" } })).toMatchObject({
			body: { error: "INVALID_TIME_ZONE" },
			status: 422,
		});
		const another = await create.unit(panel.company);
		expect(
			await owner.call("PATCH /units/{unitId}", { body: { name }, params: { unitId: another.id } }),
		).toMatchObject({ body: { error: "UNIT_NAME_TAKEN" }, status: 409 });
		expect(
			await owner.call("PATCH /units/{unitId}", {
				body: { timeZone: "Nowhere/Nada" },
				params: { unitId: another.id },
			}),
		).toMatchObject({ body: { error: "INVALID_TIME_ZONE" }, status: 422 });
	});

	test("invalid data, a manager and an attendant open nothing", async () => {
		const { attendant, manager, owner, statuses } = panel;
		const before = await prisma.unit.count();
		const name = `Loja ${crypto.randomUUID()}`;
		for (const change of [{ name: "" }, { deliveryFee: -1 }, { cnpj: "123" }, { imageUrl: "photo" }])
			expect((await owner.call(add, { body: { name, ...change } })).status).toBe(422);
		expect(await owner.call(add, { body: { cnpj: "11111111111111", name } })).toMatchObject({
			body: { error: "INVALID_CNPJ" },
			status: 400,
		});
		expect(await statuses(add, { body: { name } }, manager, attendant)).toEqual([401, 403, 403]);
		expect(await prisma.unit.count()).toBe(before);
	});
});

describe("PATCH /units/{unitId}", () => {
	const edit = "PATCH /units/{unitId}";

	test("a manager changes the assigned unit and keeps the omitted fields", async () => {
		const { api, company } = panel;
		const unit = await create.unit(company);
		const manager = await api.as("manager", { units: [unit] });
		const body = { bannerUrls: ["https://cdn.test/a.png"], deliveryFee: 900, isOpenManual: null };
		expect(await manager.call(edit, of(unit, body))).toMatchObject({ body, status: 200 });
		expect(await stored(unit.id)).toMatchObject({ ...body, name: unit.name, phone: unit.phone });
	});

	test("invalid data, another unit, another company or a refused person changes nothing", async () => {
		const { attendant, foreignUnit, manager, otherUnit, owner, statuses, unit } = panel;
		const before = await Promise.all([unit, otherUnit, foreignUnit].map(({ id }) => stored(id)));
		const body = { deliveryFee: 1 };
		for (const invalid of [{ name: "" }, { deliveryFee: -1 }, { bannerLinks: ["javascript:alert(1)"] }])
			expect((await manager.call(edit, of(unit, invalid))).status).toBe(422);
		expect((await manager.call(edit, of(unit, { cnpj: "11111111111111" }))).status).toBe(400);
		expect(await owner.call(edit, of(foreignUnit, body))).toMatchObject(missing);
		expect(await statuses(edit, of(otherUnit, body), manager)).toEqual([401, 403]);
		expect((await attendant.call(edit, of(unit, body))).status).toBe(403);
		expect(await Promise.all([unit, otherUnit, foreignUnit].map(({ id }) => stored(id)))).toEqual(before);
	});
});

describe("DELETE /units/{unitId}", () => {
	const remove = "DELETE /units/{unitId}";

	test("the owner deletes a unit without orders; one with orders is only deactivated", async () => {
		const { company, customer, owner } = panel;
		const [fresh, used] = [await create.unit(company), await create.unit(company)];
		const order = await create.order({ customer: customer.customer, unit: used });
		expect((await owner.call(remove, of(fresh))).status).toBe(200);
		expect(await stored(fresh.id)).toBeNull();
		expect((await owner.call(remove, of(used))).status).toBe(200);
		expect(await stored(used.id)).toMatchObject({ active: false });
		expect(await prisma.order.count({ where: { id: order.id } })).toBe(1);
	});

	test("another company or an attendant deletes nothing", async () => {
		const { attendant, foreignUnit, owner, statuses, unit } = panel;
		expect(await owner.call(remove, of(foreignUnit))).toMatchObject(missing);
		expect(await statuses(remove, of(unit), attendant)).toEqual([401, 403]);
		expect(await stored(unit.id)).not.toBeNull();
		expect(await stored(foreignUnit.id)).toMatchObject({ active: true });
	});
});

/** Everything kept apart from the unit itself. */
const settingsOf = async ({ id: unitId }: { id: string }) => ({
	hours: await prisma.unitHours.findMany({ orderBy: { weekday: "asc" }, where: { unitId } }),
	images: await prisma.unitPromotionalImage.findMany({ orderBy: { position: "asc" }, where: { unitId } }),
	neighborhoods: await prisma.unitNeighborhood.findMany({ orderBy: { fee: "asc" }, where: { unitId } }),
	zones: await prisma.deliveryZone.findMany({ orderBy: { radiusKm: "asc" }, where: { unitId } }),
});
let sequence = 0;
const neighborhood = (city = "Recife") =>
	prisma.neighborhood.create({ data: { city, name: `Bairro ${++sequence}`, state: "PE" } });
const image = (company: { id: string }) =>
	prisma.promotionalImage.create({
		data: { companyId: company.id, imageUrl: "https://cdn.test/banner.png", title: "Combo" },
	});

describe("hours, delivery and banners of a unit", () => {
	const SECTIONS: [section: string, body: object][] = [
		["hours", { hours: [{ closed: false, closesAt: "22:00", opensAt: "18:00", weekday: 5 }] }],
		["delivery-zones", { zones: [{ fee: 100, radiusKm: 1 }] }],
		["neighborhoods", { neighborhoods: [] }],
		["promotional-images", { promotionalImageIds: [] }],
	];

	test("the given weekdays are saved and answered in order, the others stay", async () => {
		const { manager, unit } = panel;
		const day = (weekday: number, opensAt: string) => ({
			closed: false,
			closesAt: "23:00",
			opensAt,
			weekday,
		});
		const [sunday, monday] = [day(0, "10:00"), day(1, "11:00")];
		await manager.call("PUT /units/{unitId}/hours", of(unit, { hours: [monday, sunday] }));
		const later = day(1, "12:00");
		const answer = await manager.call("PUT /units/{unitId}/hours", of(unit, { hours: [later] }));
		expect(answer).toMatchObject({ body: [sunday, later], status: 200 });
		expect((await settingsOf(unit)).hours).toMatchObject([sunday, later]);
		expect((await manager.call("GET /units/{unitId}/hours", of(unit))).body).toMatchObject([sunday, later]);
	});

	test("the delivery zones are replaced as a whole, nearest first", async () => {
		const { manager, unit } = panel;
		const [near, far] = [
			{ etaMaxMinutes: 30, etaMinMinutes: 20, fee: 300, radiusKm: 1.5 },
			{ etaMaxMinutes: null, etaMinMinutes: null, fee: 800, radiusKm: 6 },
		];
		const save = (zones: object[]) => manager.call("PUT /units/{unitId}/delivery-zones", of(unit, { zones }));
		await save([{ fee: 1, radiusKm: 99 }]);
		expect(await save([far, near])).toMatchObject({ body: [near, far], status: 200 });
		expect((await settingsOf(unit)).zones).toMatchObject([near, far]);
		expect((await manager.call("GET /units/{unitId}/delivery-zones", of(unit))).body).toMatchObject([
			near,
			far,
		]);
		expect(await save([near, { ...far, radiusKm: near.radiusKm }])).toMatchObject({
			body: { error: "DUPLICATE_ZONE_RADIUS" },
			status: 400,
		});
		expect((await settingsOf(unit)).zones).toHaveLength(2);
	});

	test("each neighborhood of the city has its own fee or is never served", async () => {
		const { manager, unit } = panel;
		const [served, refused] = [await neighborhood(), await neighborhood()];
		const neighborhoods = [
			{ etaMaxMinutes: 40, etaMinMinutes: 25, fee: 450, neighborhoodId: served.id },
			{ excluded: true, fee: 999, neighborhoodId: refused.id },
		];
		const save = (rows: object[]) =>
			manager.call("PUT /units/{unitId}/neighborhoods", of(unit, { neighborhoods: rows }));
		expect((await save(neighborhoods)).status).toBe(200);
		const expected = [
			{ excluded: true, fee: 0, neighborhoodId: refused.id },
			{ etaMaxMinutes: 40, etaMinMinutes: 25, excluded: false, fee: 450, neighborhoodId: served.id },
		];
		expect((await settingsOf(unit)).neighborhoods).toMatchObject(expected);
		const { body } = await manager.call("GET /units/{unitId}/neighborhoods", of(unit));
		expect(body.sort((a: { fee: number }, b: { fee: number }) => a.fee - b.fee)).toMatchObject(expected);
		const elsewhere = await neighborhood("Natal");
		expect(await save([{ fee: 1, neighborhoodId: elsewhere.id }])).toMatchObject({
			body: { error: "NEIGHBORHOOD_NOT_FOUND" },
			status: 404,
		});
		expect((await settingsOf(unit)).neighborhoods).toHaveLength(2);
	});

	test("the banners appear in the chosen order, never one of another company", async () => {
		const { company, foreign, manager, unit } = panel;
		const [first, second, strange] = [await image(company), await image(company), await image(foreign)];
		const save = (...images: { id: string }[]) =>
			manager.call(
				"PUT /units/{unitId}/promotional-images",
				of(unit, { promotionalImageIds: ids(...images) }),
			);
		await save(first, second);
		const answer = await save(second, first);
		expect(answer.status).toBe(200);
		expect(listed(answer.body, first, second)).toEqual(ids(second, first));
		const { body } = await manager.call("GET /units/{unitId}/promotional-images", of(unit));
		expect(listed(body, first, second)).toEqual(ids(second, first));
		expect(await save(strange)).toMatchObject({
			body: { error: "PROMOTIONAL_IMAGE_NOT_FOUND" },
			status: 404,
		});
		expect((await settingsOf(unit)).images.map(row => row.promotionalImageId)).toEqual(ids(second, first));
	});

	test.each(
		SECTIONS,
	)("%s of another unit or company are neither shown nor changed", async (section, body) => {
		const { attendant, customer, foreignUnit, manager, otherUnit, owner, statuses, unit } = panel;
		const [read, save] = [`GET /units/{unitId}/${section}`, `PUT /units/{unitId}/${section}`];
		const targets = [unit, otherUnit, foreignUnit];
		await Promise.all(
			[otherUnit, foreignUnit].map(async ({ companyId, id: unitId }) => {
				await prisma.unitHours.createMany({ data: [{ unitId, weekday: 2 }], skipDuplicates: true });
				await prisma.deliveryZone.createMany({
					data: [{ fee: 5, radiusKm: 5, unitId }],
					skipDuplicates: true,
				});
				await prisma.unitNeighborhood.create({
					data: { fee: 5, neighborhoodId: (await neighborhood()).id, unitId },
				});
				await prisma.unitPromotionalImage.create({
					data: { promotionalImageId: (await image({ id: companyId })).id, unitId },
				});
			}),
		);
		const before = await Promise.all(targets.map(settingsOf));
		expect(await statuses(read, of(otherUnit), manager)).toEqual([401, 403]);
		expect((await customer.call(read, of(unit))).status).toBe(403);
		expect(await owner.call(read, of(foreignUnit))).toMatchObject(missing);
		expect(await statuses(save, of(otherUnit, body), manager)).toEqual([401, 403]);
		expect((await attendant.call(save, of(unit, body))).status).toBe(403);
		expect(await owner.call(save, of(foreignUnit, body))).toMatchObject(missing);
		expect(await Promise.all(targets.map(settingsOf))).toEqual(before);
	});

	test("invalid values change nothing", async () => {
		const { manager, unit } = panel;
		const before = await settingsOf(unit);
		const day = { closed: false, closesAt: null, opensAt: null };
		expect(
			await manager.call(
				"PUT /units/{unitId}/hours",
				of(unit, { hours: [{ ...day, closesAt: "25:99", opensAt: "99:00", weekday: 0 }] }),
			),
		).toMatchObject({ body: { error: "INVALID_HOURS" }, status: 422 });
		for (const [section, body] of [
			["hours", { hours: [{ ...day, weekday: 7 }] }],
			["delivery-zones", { zones: [{ fee: -1, radiusKm: 2 }] }],
			["delivery-zones", { zones: [{ fee: 1, radiusKm: 0 }] }],
			["neighborhoods", { neighborhoods: [{ fee: -1, neighborhoodId: "any" }] }],
			["promotional-images", {}],
		] as const)
			expect((await manager.call(`PUT /units/{unitId}/${section}`, of(unit, body))).status).toBe(422);
		expect(await settingsOf(unit)).toEqual(before);
	});
});
