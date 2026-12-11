export interface StaffOrder {
	createdAt: string;
	deliveryFeeCents: number;
	destination: string | null;
	displayNumber: number;
	minutes: number | null;
	orderId: string;
	totalCents: number;
}

export interface StaffRow {
	averageMinutes: number | null;
	canceledOrderCount: number;
	deliveryFeeCents: number;
	fastestMinutes: number | null;
	orderCount: number;
	orders: StaffOrder[];
	slowestMinutes: number | null;
	totalCents: number;
	userId: string;
	userName: string;
}

export type StaffVariant = "cooks" | "couriers";
