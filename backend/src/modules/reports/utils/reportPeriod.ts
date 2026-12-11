import { zonedDate, zonedParts } from "../../orders/useCases/zonedTime";
import type { GetReportsQuery } from "../dtos";

export type ReportGroupBy = "dayOfMonth" | "dayOfWeek" | "hourOfDay" | "month" | "quarter" | "year";
export type ReportPeriod = NonNullable<GetReportsQuery["period"]>;

export function getReportPeriodStart(period?: ReportPeriod, now = new Date(), timeZone?: string): Date | undefined {
	const { day, month, year } = zonedParts(now, timeZone);
	if (period === "today") return zonedDate(year, month, day, 0, 0, timeZone);
	if (period === "yesterday") return zonedDate(year, month, day - 1, 0, 0, timeZone);
	if (period === "week") return zonedDate(year, month, day - 6, 0, 0, timeZone);
	if (period === "month") return zonedDate(year, month, 1, 0, 0, timeZone);
	if (period === "lastMonth") return zonedDate(year, month - 1, 1, 0, 0, timeZone);
	if (period === "quarter") return zonedDate(year, Math.floor(month / 3) * 3, 1, 0, 0, timeZone);
	if (period === "semester") return zonedDate(year, month < 6 ? 0 : 6, 1, 0, 0, timeZone);
	if (period === "year") return zonedDate(year, 0, 1, 0, 0, timeZone);
	return undefined;
}

export function getReportPeriodEnd(period?: ReportPeriod, now = new Date(), timeZone?: string): Date | undefined {
	const { day, month, year } = zonedParts(now, timeZone);
	if (period === "yesterday") return zonedDate(year, month, day, 0, 0, timeZone);
	if (period === "lastMonth") return zonedDate(year, month, 1, 0, 0, timeZone);
	if (period === "today" || period === "week") return zonedDate(year, month, day + 1, 0, 0, timeZone);
	if (period === "month") return zonedDate(year, month + 1, 1, 0, 0, timeZone);
	if (period === "quarter") return zonedDate(year, Math.floor(month / 3) * 3 + 3, 1, 0, 0, timeZone);
	if (period === "semester") return zonedDate(year, month < 6 ? 6 : 12, 1, 0, 0, timeZone);
	if (period === "year") return zonedDate(year + 1, 0, 1, 0, 0, timeZone);
	return undefined;
}

/** Midnight in `timeZone` of a `YYYY-MM-DD` string, `dayOffset` days later. */
function zonedMidnight(date: string, dayOffset: number, timeZone?: string): Date {
	const [year = 0, month = 1, day = 1] = date.slice(0, 10).split("-").map(Number);
	return zonedDate(year, month - 1, day + dayOffset, 0, 0, timeZone);
}

export function getReportDateRange(
	period: ReportPeriod | undefined,
	startDate: string | undefined,
	endDate: string | undefined,
	now = new Date(),
	timeZone?: string,
): { since: Date | undefined; until: Date | undefined } {
	if (startDate && endDate) {
		return { since: zonedMidnight(startDate, 0, timeZone), until: zonedMidnight(endDate, 1, timeZone) };
	}

	return {
		since: getReportPeriodStart(period, now, timeZone),
		until: getReportPeriodEnd(period, now, timeZone),
	};
}

export function getDefaultReportGroupBy(since: Date | undefined, now = new Date(), timeZone?: string): ReportGroupBy {
	if (!since) return "year";

	const today = zonedParts(now, timeZone);
	const start = zonedParts(since, timeZone);
	const elapsedDays = Math.round(
		(Date.UTC(today.year, today.month, today.day) - Date.UTC(start.year, start.month, start.day)) / 86_400_000,
	);
	if (elapsedDays < 2) return "hourOfDay";
	if (elapsedDays < 14) return "dayOfWeek";

	const elapsedMonths = (today.year - start.year) * 12 + today.month - start.month;
	if (elapsedMonths < 2) return "dayOfMonth";
	if (elapsedMonths < 6) return "month";
	if (elapsedMonths < 24) return "quarter";
	return "year";
}
