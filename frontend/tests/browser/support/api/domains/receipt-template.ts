import type { GetReceiptTemplate200 } from "@/lib/api/generated/api";
import { defineDomain, type Wire } from "../domain";

export type ReceiptTemplate = Wire<GetReceiptTemplate200>;

/** A short saved template, different from the default one of the screen. */
const receiptTemplate = defineDomain(
	"receipt-template",
	() => ({
		template: {
			blocks: [
				{ id: "company", type: "companyName" },
				{ id: "number", orderNumberStyle: "normal", type: "orderNumber" },
				{ id: "line", separatorStyle: "solid", type: "separator" },
				{ id: "items", type: "items" },
				{ id: "total", type: "total" },
			],
		} as ReceiptTemplate,
	}),
	{
		"GET /receipt-template": (_, state) => state.template,
		"PUT /receipt-template": ({ body }, state) => {
			state.template = body;
			return state.template;
		},
	},
);
export default receiptTemplate;
