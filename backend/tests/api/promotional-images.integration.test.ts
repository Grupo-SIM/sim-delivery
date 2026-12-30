import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { prisma } from "../support/factories";
import { ids, listed, type Panel, startPanel } from "../support/panel";

let panel: Panel;
beforeAll(async () => {
	panel = await startPanel();
}, 90_000);
afterAll(() => panel?.stop());

const image = (company: { id: string }, units: { id: string }[] = [], createdAt = new Date()) =>
	prisma.promotionalImage.create({
		data: {
			companyId: company.id,
			createdAt,
			imageUrl: "https://cdn.test/banner.png",
			title: "Combo",
			units: { create: units.map(({ id: unitId }) => ({ unitId })) },
		},
	});
const stored = (id: string) =>
	prisma.promotionalImage.findUnique({ include: { units: { orderBy: { unitId: "asc" } } }, where: { id } });
const unitsOf = async (id: string) => (await stored(id))?.units.map(({ unitId }) => unitId);
const missing = { body: { error: "PROMOTIONAL_IMAGE_NOT_FOUND" }, status: 404 };

describe("GET /promotional-images", () => {
	const list = "GET /promotional-images";

	test("shows the oldest first, without other companies", async () => {
		const { company, foreign, manager } = panel;
		const [newer, older, strange] = [
			await image(company, [], new Date("2026-02-01")),
			await image(company, [], new Date("2026-01-01")),
			await image(foreign),
		];
		const { body, status } = await manager.call(list);
		expect(status).toBe(200);
		expect(listed(body, newer, older, strange)).toEqual(ids(older, newer));
	});

	test("nobody signed in and customers are refused", async () => {
		expect(await panel.statuses(list, {}, panel.customer)).toEqual([401, 403]);
	});
});

describe("POST /promotional-images", () => {
	const add = "POST /promotional-images";
	const body = { imageUrl: "https://cdn.test/new.png", linkUrl: "/centro", title: "Terça em dobro" };

	test("a manager registers it in the own company", async () => {
		const answer = await panel.manager.call(add, { body });
		expect(answer).toMatchObject({ body, status: 200 });
		expect(await stored(answer.body.id)).toMatchObject({ ...body, companyId: panel.company.id, units: [] });
	});

	test("without a title or an image, or without permission nothing is saved", async () => {
		const { attendant, manager, statuses } = panel;
		const before = await prisma.promotionalImage.count();
		for (const change of [{ title: "" }, { imageUrl: "" }, { title: undefined }])
			expect((await manager.call(add, { body: { ...body, ...change } })).status).toBe(422);
		expect(await statuses(add, { body }, attendant)).toEqual([401, 403]);
		expect(await prisma.promotionalImage.count()).toBe(before);
	});
});

describe("PATCH /promotional-images/{promotionalImageId}", () => {
	const edit = "PATCH /promotional-images/{promotionalImageId}";

	test("changes the given fields and keeps the others", async () => {
		const { company, manager, unit } = panel;
		const { id: promotionalImageId, imageUrl } = await image(company, [unit]);
		const body = { linkUrl: "https://loja.test/combo", title: "Combo novo" };
		const answer = await manager.call(edit, { body, params: { promotionalImageId } });
		expect(answer).toMatchObject({ body: { ...body, imageUrl }, status: 200 });
		expect(await stored(promotionalImageId)).toMatchObject({ ...body, imageUrl });
	});

	test("an invalid change, another company or a refused person changes nothing", async () => {
		const { attendant, company, foreign, manager, statuses } = panel;
		const own = await stored((await image(company)).id);
		const strange = await stored((await image(foreign)).id);
		const on = (promotionalImageId: string, title: string) => ({
			body: { title },
			params: { promotionalImageId },
		});
		expect((await manager.call(edit, on(own!.id, ""))).status).toBe(422);
		expect(await manager.call(edit, on(strange!.id, "Trocada"))).toMatchObject(missing);
		expect(await statuses(edit, on(own!.id, "Trocada"), attendant)).toEqual([401, 403]);
		expect(await stored(own!.id)).toEqual(own);
		expect(await stored(strange!.id)).toEqual(strange);
	});
});

describe("DELETE /promotional-images/{promotionalImageId}", () => {
	const remove = "DELETE /promotional-images/{promotionalImageId}";

	test("removes the image, also from the units", async () => {
		const { company, manager, unit } = panel;
		const { id: promotionalImageId } = await image(company, [unit]);
		expect((await manager.call(remove, { params: { promotionalImageId } })).status).toBe(200);
		expect(await stored(promotionalImageId)).toBeNull();
		expect(await prisma.unitPromotionalImage.count({ where: { promotionalImageId } })).toBe(0);
	});

	test("another company or a refused person removes nothing", async () => {
		const { attendant, company, foreign, manager, statuses } = panel;
		const [own, strange] = [await image(company), await image(foreign)];
		const on = ({ id }: { id: string }) => ({ params: { promotionalImageId: id } });
		expect(await manager.call(remove, on(strange))).toMatchObject(missing);
		expect(await statuses(remove, on(own), attendant)).toEqual([401, 403]);
		expect(await stored(own.id)).toMatchObject(own);
		expect(await stored(strange.id)).toMatchObject(strange);
	});
});

describe("GET /promotional-images/{promotionalImageId}/units", () => {
	const read = "GET /promotional-images/{promotionalImageId}/units";
	const of = ({ id }: { id: string }) => ({ params: { promotionalImageId: id } });

	test("tells the units that show the image", async () => {
		const { company, otherUnit, owner, unit } = panel;
		const { body, status } = await owner.call(read, of(await image(company, [unit, otherUnit])));
		expect(status).toBe(200);
		expect(body.sort()).toEqual(ids(unit, otherUnit).sort());
	});

	test("nobody signed in, customers and another company's image are refused", async () => {
		const { company, customer, foreign, foreignUnit, owner, statuses } = panel;
		expect(await owner.call(read, of(await image(foreign, [foreignUnit])))).toMatchObject(missing);
		expect(await statuses(read, of(await image(company)), customer)).toEqual([401, 403]);
	});

	test("a manager is told only about the assigned units", async () => {
		const { company, manager, otherUnit, unit } = panel;
		const { body } = await manager.call(read, of(await image(company, [unit, otherUnit])));
		expect(body).toEqual([unit.id]);
	});
});

describe("PUT /promotional-images/{promotionalImageId}/units", () => {
	const place = "PUT /promotional-images/{promotionalImageId}/units";
	const on = ({ id }: { id: string }, ...units: { id: string }[]) => ({
		body: { unitIds: ids(...units) },
		params: { promotionalImageId: id },
	});

	test("replaces the units that show the image", async () => {
		const { company, manager, otherUnit, owner, unit } = panel;
		const shown = await image(company, [unit]);
		const { body, status } = await owner.call(place, on(shown, otherUnit));
		expect({ body, status }).toEqual({ body: [otherUnit.id], status: 200 });
		expect(await unitsOf(shown.id)).toEqual([otherUnit.id]);
		const fresh = await image(company);
		expect((await manager.call(place, on(fresh, unit))).status).toBe(200);
		expect(await unitsOf(fresh.id)).toEqual([unit.id]);
	});

	test("saving the units keeps each image's position in the carousel", async () => {
		const { company, owner, unit } = panel;
		const [a, b, c] = [
			await image(company, [], new Date("2026-01-01")),
			await image(company, [], new Date("2026-01-02")),
			await image(company, [], new Date("2026-01-03")),
		];
		await owner.call("PUT /units/{unitId}/promotional-images", {
			body: { promotionalImageIds: [b.id, a.id] },
			params: { unitId: unit.id },
		});
		expect(await owner.call(place, on(a, unit))).toMatchObject({ body: [unit.id], status: 200 });
		expect((await owner.call(place, on(c, unit))).status).toBe(200);
		const order = await prisma.unitPromotionalImage.findMany({
			orderBy: { position: "asc" },
			where: { unitId: unit.id },
		});
		expect(order.map(row => [row.promotionalImageId, row.position])).toEqual([
			[b.id, 0],
			[a.id, 1],
			[c.id, 2],
		]);
	});

	test("another company's image or unit, or a refused person changes nothing", async () => {
		const { attendant, company, foreign, foreignUnit, owner, statuses, unit } = panel;
		const [own, strange] = [await image(company, [unit]), await image(foreign, [foreignUnit])];
		expect(await owner.call(place, on(strange, unit))).toMatchObject(missing);
		expect(await owner.call(place, on(own, foreignUnit))).toMatchObject({
			body: { error: "UNIT_NOT_FOUND" },
			status: 404,
		});
		expect((await owner.call(place, { ...on(own), body: {} })).status).toBe(422);
		expect(await statuses(place, on(own), attendant)).toEqual([401, 403]);
		expect(await unitsOf(own.id)).toEqual([unit.id]);
		expect(await unitsOf(strange.id)).toEqual([foreignUnit.id]);
	});

	test("a manager neither places it in a unit not assigned nor takes it out of there", async () => {
		const { company, manager, otherUnit, unit } = panel;
		const shown = await image(company, [otherUnit]);
		expect((await manager.call(place, on(shown, unit, otherUnit))).status).toBe(403);
		expect(await unitsOf(shown.id)).toEqual([otherUnit.id]);
		expect((await manager.call(place, on(shown, unit))).status).toBe(200);
		expect((await unitsOf(shown.id))?.sort()).toEqual(ids(unit, otherUnit).sort());
		expect((await manager.call(place, on(shown))).status).toBe(200);
		expect(await unitsOf(shown.id)).toEqual([otherUnit.id]);
	});
});
