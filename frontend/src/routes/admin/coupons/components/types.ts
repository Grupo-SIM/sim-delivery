export type CouponDiscountType = "fixed" | "percent";

export interface CouponFormState {
	categoryIds: string[];
	code: string;
	expiresAt: string;
	maxUses: number | null;
	maxUsesPerCustomer: number | null;
	minOrderCents: number;
	productIds: string[];
	type: CouponDiscountType;
	unitId: string | null;
	value: number;
}

export const emptyCouponForm: CouponFormState = {
	categoryIds: [],
	code: "",
	expiresAt: "",
	maxUses: null,
	maxUsesPerCustomer: null,
	minOrderCents: 0,
	productIds: [],
	type: "percent",
	unitId: null,
	value: 0,
};

export { dateTimeToDate, dateTimeToDigits } from "@/lib/date-time-digits";
