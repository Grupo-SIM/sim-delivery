import { t } from "elysia";
import { getLocalTime, toMinutes } from "@/modules/units/isUnitOpen";

const Time = t.String({ pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" });

/** Optional daily availability window fields ("HH:mm"); null clears it (docs/05). */
export const AvailabilityWindowFields = {
	availableFrom: t.Optional(t.Nullable(Time)),
	availableUntil: t.Optional(t.Nullable(Time)),
};

export interface AvailabilityWindow {
	availableFrom: string | null;
	availableUntil: string | null;
}

interface HoursRow {
	closed: boolean;
	closesAt: string | null;
	opensAt: string | null;
	weekday: number;
}

const DAY = 1440;

/**
 * Whether an item with a daily window is visible at `now`. A null bound defaults to the unit's
 * opening (from) / closing (until) time of the current business day (the previous weekday while
 * still inside its after-midnight tail). A bound with no usable default is unbounded. Windows
 * with until <= from cross midnight.
 */
export function isWithinAvailability(
	window: Partial<AvailabilityWindow>,
	hours: HoursRow[],
	now: Date = new Date(),
	timeZone?: string,
): boolean {
	const { availableFrom: from, availableUntil: until } = window;
	if (!from && !until) return true;

	const { current, weekday } = getLocalTime(now, timeZone);
	const usable = (row: HoursRow | undefined) => (row && !row.closed && row.opensAt && row.closesAt ? row : undefined);
	const today = usable(hours.find(row => row.weekday === weekday));
	const yesterday = usable(hours.find(row => row.weekday === (weekday + 6) % 7));
	const inYesterdayTail =
		yesterday && toMinutes(yesterday.closesAt!) <= toMinutes(yesterday.opensAt!) && current < toMinutes(yesterday.closesAt!);
	const day = inYesterdayTail ? yesterday : today;

	const start = from ? toMinutes(from) : day ? toMinutes(day.opensAt!) : undefined;
	let end = until ? toMinutes(until) : day ? toMinutes(day.closesAt!) : undefined;
	if (start === undefined || end === undefined) {
		return (start === undefined || current >= start) && (end === undefined || current < end);
	}
	if (end <= start) end += DAY;

	return (current >= start && current < end) || (current + DAY >= start && current + DAY < end);
}
