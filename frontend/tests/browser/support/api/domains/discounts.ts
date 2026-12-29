import type { GetDiscounts200 } from "@/lib/api/generated/api";
import { createdAt } from "../../company";
import { defineDomain, findOr404, newId, removeById, type Wire } from "../domain";

export type Discount = Wire<GetDiscounts200[number]>;

export function makeDiscount(changes: Partial<Discount> = {}): Discount {
	return {
		active: true,
		categoryIds: [],
		companyId: "company",
		createdAt,
		endsAt: null,
		id: "discount",
		kind: "real",
		name: "Semana do bolo",
		productIds: ["product"],
		startsAt: null,
		tagIds: [],
		type: "percent",
		unitIds: [],
		updatedAt: createdAt,
		value: 20,
		...changes,
	};
}

const discounts = defineDomain("discounts", () => ({ discounts: [makeDiscount()] }), {
	"DELETE /discounts/{discountId}": ({ params }, state) => {
		findOr404(state.discounts, params.discountId!, "DISCOUNT_NOT_FOUND");
		removeById(state.discounts, params.discountId!);
		return { ok: true };
	},
	"GET /discounts": ({ query }, state) => {
		const unit = query.get("unitId");
		return state.discounts.filter(({ unitIds }) => !unit || !unitIds.length || unitIds.includes(unit));
	},
	"PATCH /discounts/{discountId}": ({ body, params }, state) =>
		Object.assign(findOr404(state.discounts, params.discountId!, "DISCOUNT_NOT_FOUND"), body),
	"POST /discounts": ({ body }, state, { scenario }) => {
		const discount = makeDiscount({ ...body, companyId: scenario.company.slug, id: newId("discount") });
		state.discounts.unshift(discount);
		return discount;
	},
});
export default discounts;
