import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as create from "../support/factories";
import { prisma } from "../support/factories";
import { type Panel, startPanel } from "../support/panel";

const groups = "/products/{productId}/option-groups";
const list = `GET ${groups}`;
const save = `PUT ${groups}`;
const addGroup = `POST ${groups}`;
const copyGroup = `POST ${groups}/copy`;
const editGroup = `PATCH ${groups}/{groupId}`;
const removeGroup = `DELETE ${groups}/{groupId}`;
const addOption = `POST ${groups}/{groupId}/options`;
const editOption = `PATCH ${groups}/{groupId}/options/{optionId}`;
const removeOption = `DELETE ${groups}/{groupId}/options/{optionId}`;
const pauseOption = "PATCH /products/{productId}/options/{optionId}/availability";

let panel: Panel;
beforeAll(async () => {
	panel = await startPanel();
}, 90_000);
afterAll(() => panel?.stop());

/** Product with the group "Molhos" and the options "Verde" and "Barbecue", in this order. */
async function menu(company: { id: string }, ...units: { id: string }[]) {
	const product = await create.product(company, { units });
	const group = await prisma.optionGroup.create({
		data: {
			name: "Molhos",
			options: {
				create: [
					{ name: "Verde", priceDeltaCents: 100, sortOrder: 0 },
					{ name: "Barbecue", priceDeltaCents: 200, sortOrder: 1 },
				],
			},
			productId: product.id,
		},
		include: { options: { orderBy: { sortOrder: "asc" } } },
	});
	const [first, second] = group.options;
	return {
		...product,
		group,
		params: { groupId: group.id, optionId: first!.id, productId: product.id },
		second: second!,
	};
}
const stored = (productId: string) =>
	prisma.optionGroup.findMany({
		include: { options: { orderBy: { sortOrder: "asc" } } },
		orderBy: { sortOrder: "asc" },
		where: { productId },
	});

describe("groups of a product", () => {
	test("a manager creates, edits and removes one, and the list follows the order", async () => {
		const { company, manager, unit } = panel;
		const { id: productId, params } = await menu(company, unit);
		const body = { maxSelect: 2, name: "Bordas", priceRule: "highest", required: true, sortOrder: 5 };
		const created = await manager.call(addGroup, { body, params });
		expect(created).toMatchObject({ body: { ...body, productId }, status: 200 });
		const groupId = created.body.id;
		expect((await stored(productId)).at(-1)).toMatchObject({ ...body, id: groupId, options: [] });
		const change = { maxSelect: null, name: "Borda recheada", sortOrder: 0 };
		expect((await manager.call(editGroup, { body: change, params: { ...params, groupId } })).status).toBe(
			200,
		);
		expect((await stored(productId)).find(({ id }) => id === groupId)).toMatchObject({
			maxSelect: null,
			name: "Borda recheada",
			priceRule: "highest",
			required: true,
		});
		await manager.call(editGroup, { body: { sortOrder: 9 }, params });
		const { body: answered, status } = await manager.call(list, { params });
		expect(status).toBe(200);
		expect(answered.map(({ name }: { name: string }) => name)).toEqual(["Borda recheada", "Molhos"]);
		expect((await manager.call(removeGroup, { params })).status).toBe(200);
		expect((await stored(productId)).map(({ id }) => id)).toEqual([groupId]);
	});

	test("a group is copied from another product, with its options, to the end", async () => {
		const { company, manager, unit } = panel;
		const [source, target] = [await menu(company, unit), await menu(company, unit)];
		const body = { sourceGroupId: source.group.id, sourceProductId: source.id };
		expect((await manager.call(copyGroup, { body, params: target.params })).status).toBe(200);
		expect(await stored(target.id)).toMatchObject([
			{ id: target.group.id },
			{
				name: "Molhos",
				options: [{ name: "Verde", priceDeltaCents: 100 }, { name: "Barbecue" }],
				sortOrder: 1,
			},
		]);
		expect(await stored(source.id)).toHaveLength(1);
	});

	test("saving them all makes the product match what was sent", async () => {
		const { company, manager, unit } = panel;
		const { group, id: productId, params, second } = await menu(company, unit);
		const body = {
			groups: [
				{
					id: group.id,
					name: "Molhos da casa",
					options: [
						{ id: second.id, name: "Barbecue defumado", priceDeltaCents: 250, sortOrder: 0 },
						{ name: "Alho", priceDeltaCents: 0, sortOrder: 1 },
					],
					priceRule: "sum",
					sortOrder: 0,
				},
				{ name: "Extras", options: [], priceRule: "average", sortOrder: 1 },
			],
		};
		const answer = await manager.call(save, { body, params });
		const expected = [
			{
				id: group.id,
				name: "Molhos da casa",
				options: [{ id: second.id, name: "Barbecue defumado", priceDeltaCents: 250 }, { name: "Alho" }],
			},
			{ name: "Extras", options: [], priceRule: "average" },
		];
		expect(answer).toMatchObject({ body: expected, status: 200 });
		expect(await stored(productId)).toMatchObject(expected);
	});
});

describe("options of a group", () => {
	test("a manager creates, edits and removes one", async () => {
		const { company, manager, unit } = panel;
		const { group, id: productId, params, second } = await menu(company, unit);
		const body = {
			imageUrl: "https://cdn.test/a.png",
			maxPerItem: 3,
			name: "Mostarda",
			priceDeltaCents: -50,
			sortOrder: 2,
		};
		const created = await manager.call(addOption, { body, params });
		expect(created).toMatchObject({ body: { ...body, groupId: group.id }, status: 200 });
		const change = { imageUrl: null, name: "Pesto" };
		expect((await manager.call(editOption, { body: change, params })).status).toBe(200);
		await manager.call(removeOption, { params: { ...params, optionId: second.id } });
		expect((await stored(productId))[0]?.options).toMatchObject([
			{ id: params.optionId, imageUrl: null, name: "Pesto", priceDeltaCents: 100 },
			{ ...body, id: created.body.id },
		]);
	});

	test("an attendant pauses an option in the unit, and a manager in all of them", async () => {
		const { attendant, company, manager, otherUnit, owner, unit } = panel;
		const { params } = await menu(company, unit, otherUnit);
		const seen = async (unitId?: string) => {
			const { body } = await owner.call(list, { params, query: { unitId } });
			return body[0].options.map(({ available }: { available: boolean }) => available);
		};
		const body = { available: false, unitId: unit.id };
		expect(await attendant.call(pauseOption, { body, params })).toMatchObject({
			body: { available: false },
			status: 200,
		});
		expect([await seen(unit.id), await seen(otherUnit.id), await seen()]).toEqual([
			[false, true],
			[true, true],
			[true, true],
		]);
		expect((await manager.call(pauseOption, { body: { available: false }, params })).status).toBe(200);
		expect(await seen(otherUnit.id)).toEqual([false, true]);
	});
});

describe("what is refused", () => {
	const group = { name: "Trocado", priceRule: "sum" };
	const option = { name: "Trocada", priceDeltaCents: 1 };
	const WRITES: [name: string, body: object | undefined][] = [
		[addGroup, group],
		[copyGroup, undefined],
		[save, { groups: [] }],
		[editGroup, { name: "Trocado" }],
		[removeGroup, undefined],
		[addOption, option],
		[editOption, option],
		[removeOption, undefined],
		[pauseOption, { available: false }],
	];

	test.each(WRITES)("%s changes nothing of another company, nor for who may not", async (name, sent) => {
		const { attendant, company, foreign, foreignUnit, manager, owner, statuses, unit } = panel;
		const [own, strange] = [await menu(company, unit), await menu(foreign, foreignUnit)];
		const before = [await stored(own.id), await stored(strange.id)];
		const body = name === copyGroup ? { sourceGroupId: own.group.id, sourceProductId: own.id } : sent;
		expect(await statuses(name, { body, params: own.params }, attendant)).toEqual([401, 403]);
		for (const caller of [manager, owner])
			expect(await caller.call(name, { body, params: strange.params })).toMatchObject({
				body: { error: "PRODUCT_NOT_FOUND" },
				status: 404,
			});
		expect([await stored(own.id), await stored(strange.id)]).toEqual(before);
	});

	test("a group or an option of another product is not reached through this one", async () => {
		const { company, foreign, manager, unit } = panel;
		const [own, other, strange] = [await menu(company, unit), await menu(company), await menu(foreign)];
		const before = await Promise.all([own, other, strange].map(({ id }) => stored(id)));
		const invalid = { body: { error: "INVALID_OPTION_GROUP" }, status: 404 };
		for (const { group: another, params } of [other, strange]) {
			const mixed = { ...params, productId: own.id };
			for (const [name, body] of WRITES.filter(
				([each]) => each.includes("{groupId}") || each === pauseOption,
			))
				expect(await manager.call(name, { body, params: mixed })).toMatchObject(invalid);
			const groupsSent = [{ ...group, id: another.id, options: [] }];
			expect(await manager.call(save, { body: { groups: groupsSent }, params: own.params })).toMatchObject(
				invalid,
			);
		}
		const foreignSource = { sourceGroupId: strange.group.id, sourceProductId: strange.id };
		expect(await manager.call(copyGroup, { body: foreignSource, params: own.params })).toMatchObject(invalid);
		expect(await Promise.all([own, other, strange].map(({ id }) => stored(id)))).toEqual(before);
	});

	test("invalid values change nothing", async () => {
		const { company, manager, unit } = panel;
		const { id, params } = await menu(company, unit);
		const before = await stored(id);
		for (const [name, body] of [
			[addGroup, { ...group, name: "" }],
			[addGroup, { ...group, priceRule: "lowest" }],
			[copyGroup, {}],
			[editGroup, { maxSelect: 0 }],
			[addOption, { name: "Sem preço" }],
			[editOption, { maxPerItem: 0 }],
			[save, { groups: [{ ...group, options: [{ name: "" }] }] }],
			[pauseOption, {}],
		] as const)
			expect((await manager.call(name, { body, params })).status).toBe(422);
		expect(await stored(id)).toEqual(before);
	});

	test("a unit not assigned, or that does not sell the product, pauses nothing", async () => {
		const { attendant, company, foreignUnit, manager, otherUnit, owner, unit } = panel;
		const { params } = await menu(company, otherUnit);
		const at = ({ id: unitId }: { id: string }) => ({ body: { available: false, unitId }, params });
		for (const caller of [attendant, manager])
			expect((await caller.call(pauseOption, at(otherUnit))).status).toBe(403);
		for (const where of [unit, foreignUnit])
			expect(await owner.call(pauseOption, at(where))).toMatchObject({
				body: { error: "PRODUCT_NOT_FOUND" },
				status: 404,
			});
		const { optionId } = params;
		expect(await prisma.unitProductOptionOverride.count({ where: { optionId } })).toBe(0);
	});

	test("the options are not shown to customers, nor as seen by another unit or company", async () => {
		const { company, customer, foreign, manager, otherUnit, owner, statuses, unit } = panel;
		const [own, strange] = [await menu(company, unit), await menu(foreign)];
		expect(await statuses(list, { params: own.params }, customer)).toEqual([401, 403]);
		expect((await manager.call(list, { params: own.params, query: { unitId: otherUnit.id } })).status).toBe(
			403,
		);
		expect((await owner.call(list, { params: strange.params })).status).toBe(404);
	});
});
