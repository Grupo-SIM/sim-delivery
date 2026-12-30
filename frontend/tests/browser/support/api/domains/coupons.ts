import type { GetCoupons200 } from "@/lib/api/generated/api";
import { createdAt } from "../../company";
import { defineDomain, findOr404, newId, refuse, removeById, type Wire } from "../domain";

export type Coupon = Wire<GetCoupons200[number]>;

export function makeCoupon(changes: Partial<Coupon> = {}): Coupon {
	return {
		active: true,
		categoryIds: [],
		code: "BEMVINDO10",
		companyId: "company",
		createdAt,
		expiresAt: null,
		id: "coupon",
		maxUses: null,
		maxUsesPerCustomer: null,
		minOrderCents: 0,
		productIds: [],
		type: "percent",
		unitId: null,
		updatedAt: createdAt,
		usedCount: 0,
		value: 10,
		...changes,
	};
}

const coupons = defineDomain("coupons", () => ({ coupons: [makeCoupon()] }), {
	"DELETE /coupons/{couponId}": ({ params }, state) => {
		findOr404(state.coupons, params.couponId!, "COUPON_NOT_FOUND");
		removeById(state.coupons, params.couponId!);
		return { ok: true };
	},
	"GET /coupons": ({ query }, state) => {
		const unit = query.get("unitId");
		// Inactive ones last, then the newest first.
		return state.coupons
			.filter(coupon => !unit || !coupon.unitId || coupon.unitId === unit)
			.sort((a, b) => Number(b.active) - Number(a.active) || b.createdAt.localeCompare(a.createdAt));
	},
	"PATCH /coupons/{couponId}": ({ body, params }, state) => {
		const coupon = findOr404(state.coupons, params.couponId!, "COUPON_NOT_FOUND");
		const code = body.code?.toUpperCase() ?? coupon.code;
		if (state.coupons.some(each => each !== coupon && each.code === code)) return refuse(409, "CODE_TAKEN");
		return Object.assign(coupon, body, { code });
	},
	"POST /coupons": ({ body }, state, { scenario }) => {
		const code = body.code.toUpperCase();
		if (state.coupons.some(coupon => coupon.code === code)) return refuse(409, "CODE_TAKEN");
		const coupon = makeCoupon({ ...body, code, companyId: scenario.company.slug, id: newId("coupon") });
		state.coupons.unshift(coupon);
		return coupon;
	},
});
export default coupons;
