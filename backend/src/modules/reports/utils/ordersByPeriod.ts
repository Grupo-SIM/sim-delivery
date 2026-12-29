import { wallClockFields, zonedParts } from "../../orders/useCases/zonedTime";
import type { ReportGroupBy } from "./reportPeriod";

export interface OrdersByPeriodItem {
	key: string;
	label: string;
	orderCount: number;
}

const WEEKDAYS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const MONTHS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

export function getOrdersByPeriod(
	orders: { createdAt: Date }[],
	groupBy: ReportGroupBy,
	since: Date | undefined,
	now = new Date(),
	until?: Date,
	timeZone?: string,
): OrdersByPeriodItem[] {
	const buckets = createBuckets(orders, groupBy, since, now, until, timeZone);
	const bucketsByKey = new Map(buckets.map(bucket => [bucket.key, bucket]));

	for (const order of orders) {
		const bucket = bucketsByKey.get(getBucketKey(order.createdAt, groupBy, timeZone));
		if (bucket) bucket.orderCount += 1;
	}

	return buckets;
}

function createBuckets(
	orders: { createdAt: Date }[],
	groupBy: ReportGroupBy,
	since: Date | undefined,
	now: Date,
	until: Date | undefined,
	timeZone: string | undefined,
): OrdersByPeriodItem[] {
	if (groupBy === "hourOfDay") return range(24).map(hour => bucket(String(hour), String(hour)));
	if (groupBy === "dayOfWeek") return WEEKDAYS.map((label, index) => bucket(String(index), label));
	if (groupBy === "dayOfMonth") return range(31).map(index => bucket(String(index + 1), String(index + 1)));
	if (groupBy === "month") {
		if (!since || !until) return MONTHS.map((label, index) => bucket(String(index), label));

		const sinceParts = zonedParts(since, timeZone);
		const untilParts = zonedParts(until, timeZone);
		const monthCount = (untilParts.year - sinceParts.year) * 12 + untilParts.month - sinceParts.month;
		if (monthCount <= 0 || monthCount > 12) {
			return MONTHS.map((label, index) => bucket(String(index), label));
		}

		return range(monthCount).map(index => {
			const month = (sinceParts.month + index) % 12;
			return bucket(String(month), MONTHS[month]);
		});
	}
	if (groupBy === "quarter") return range(4).map(index => bucket(String(index), `T${index + 1}`));

	const currentYear = zonedParts(now, timeZone).year;
	// Without a start, the whole history counts: begin at the first order.
	const firstOrder = orders.reduce(
		(first, { createdAt }) => Math.min(first, createdAt.getTime()),
		now.getTime(),
	);
	const firstYear = zonedParts(since ?? new Date(firstOrder), timeZone).year;
	return range(currentYear - firstYear + 1).map(index => {
		const year = firstYear + index;
		return bucket(String(year), String(year));
	});
}

export function getBucketKey(date: Date, groupBy: ReportGroupBy, timeZone?: string): string {
	const { day, hour, month, weekday, year } = wallClockFields(date, timeZone);
	if (groupBy === "hourOfDay") return String(hour);
	if (groupBy === "dayOfWeek") return String((weekday + 6) % 7);
	if (groupBy === "dayOfMonth") return String(day);
	if (groupBy === "month") return String(month);
	if (groupBy === "quarter") return String(Math.floor(month / 3));
	return String(year);
}

function bucket(key: string, label: string): OrdersByPeriodItem {
	return { key, label, orderCount: 0 };
}

function range(length: number): number[] {
	return Array.from({ length }, (_, index) => index);
}
