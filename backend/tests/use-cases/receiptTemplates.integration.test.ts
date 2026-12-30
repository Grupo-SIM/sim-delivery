import { expect, test } from "bun:test";
import { defaultReceiptTemplate } from "../../src/modules/receiptTemplates/defaultReceiptTemplate";
import { GetReceiptTemplate, UpdateReceiptTemplate } from "../../src/modules/receiptTemplates/useCases";
import * as create from "../support/factories";
import { prisma } from "../support/factories";

const get = ({ id }: { id: string }) => new GetReceiptTemplate(prisma).execute(id);
const blocks = [
	{ content: "Obrigado!", id: "thanks", type: "text" as const },
	{ id: "line", type: "separator" as const },
	{ id: "items", type: "items" as const },
];

test("saving a template changes only that company, keeping the order of the blocks", async () => {
	const [company, other] = [await create.company(), await create.company()];
	expect(await get(company)).toEqual(defaultReceiptTemplate);
	expect(await new UpdateReceiptTemplate(prisma).execute({ blocks, companyId: company.id })).toEqual({
		blocks,
	});
	expect(await get(company)).toEqual({ blocks });
	expect(await get(other)).toEqual(defaultReceiptTemplate);
});

test("an invalid template is refused and the saved one stays", async () => {
	const company = await create.company();
	const update = new UpdateReceiptTemplate(prisma);
	await update.execute({ blocks, companyId: company.id });
	const invalid = [[], [blocks[0]!, blocks[0]!], [{ content: " ", id: "empty", type: "text" as const }]];
	for (const each of invalid)
		await expect(update.execute({ blocks: each, companyId: company.id })).rejects.toThrow(
			"INVALID_RECEIPT_TEMPLATE",
		);
	await expect(update.execute({ blocks, companyId: null as unknown as string })).rejects.toThrow("FORBIDDEN");
	expect(await get(company)).toEqual({ blocks });
});

test("a company that is gone or holds an unreadable template prints the default one", async () => {
	const company = await create.company({ receiptTemplate: { blocks: [{ id: "x", type: "removedField" }] } });
	expect(await get(company)).toEqual(defaultReceiptTemplate);
	expect(await get({ id: "missing" })).toEqual(defaultReceiptTemplate);
});
