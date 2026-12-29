import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Caller } from "../support/api";
import { prisma } from "../support/factories";
import { type Panel, startPanel } from "../support/panel";

let panel: Panel;
let kitchen: Caller;
beforeAll(async () => {
	panel = await startPanel();
	kitchen = await panel.api.as("kitchen", { units: [panel.unit] });
}, 90_000);
afterAll(() => panel?.stop());

const read = "GET /receipt-template";
const save = "PUT /receipt-template";
const blocks = [
	{ align: "center", bold: true, id: "number", orderNumberStyle: "giant", type: "orderNumber" },
	{ id: "line", separatorStyle: "dashed", type: "separator" },
	{ id: "items", type: "items" },
	{ content: "Obrigado!", id: "thanks", type: "text" },
	{ content: "Volte sempre", id: "bye", type: "text" },
];
const stored = async ({ id }: { id: string }) =>
	(await prisma.company.findUniqueOrThrow({ where: { id } })).receiptTemplate;

describe("GET /receipt-template", () => {
	test("a company that never changed it gets the standard one, whatever another company saved", async () => {
		const { company, foreign, manager } = panel;
		await prisma.company.update({ data: { receiptTemplate: { blocks } }, where: { id: foreign.id } });
		const { body, status } = await manager.call(read);
		expect(status).toBe(200);
		const types = body.blocks.map(({ type }: { type: string }) => type);
		expect(types).toContain("customerName");
		expect(types).toContain("total");
		expect(await stored(company)).toBeNull();
	});

	test("who only prints does not read it", async () => {
		const { attendant, courier, statuses } = panel;
		expect(await statuses(read, {}, attendant, kitchen, courier)).toEqual([401, 403, 403, 403]);
	});
});

describe("PUT /receipt-template", () => {
	test("saves the blocks in the given order, only in the own company", async () => {
		const { company, foreign, manager, owner } = panel;
		const before = await stored(foreign);
		expect(await manager.call(save, { body: { blocks } })).toMatchObject({ body: { blocks }, status: 200 });
		expect(await stored(company)).toEqual({ blocks });
		expect((await owner.call(read)).body).toEqual({ blocks });
		expect(await stored(foreign)).toEqual(before);
	});

	test("an invalid template or a refused person keeps the saved one", async () => {
		const { attendant, company, manager, statuses } = panel;
		const before = await stored(company);
		const accepted: unknown[] = [];
		for (const invalid of [
			[],
			[{ id: "a", type: "coupon" }],
			[{ id: "", type: "items" }],
			// Each field appears once, every block has its own id and a text is never blank.
			[
				{ id: "a", type: "items" },
				{ id: "b", type: "items" },
			],
			[
				{ id: "a", type: "separator" },
				{ id: "a", type: "separator" },
			],
			[{ content: "  ", id: "a", type: "text" }],
		]) {
			const { status } = await manager.call(save, { body: { blocks: invalid } });
			if (status < 400 || status >= 500) accepted.push(invalid);
		}
		expect(accepted).toEqual([]);
		expect(await statuses(save, { body: { blocks } }, attendant, kitchen)).toEqual([401, 403, 403]);
		expect(await stored(company)).toEqual(before);
	});
});
