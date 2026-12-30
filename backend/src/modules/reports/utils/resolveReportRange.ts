import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import { isValidDateOnly, isValidTimeZone } from "@/shared/timeZone";
import type { GetReportsQuery } from "../dtos";
import { ReportErrors } from "../errors";
import { getReportDateRange } from "./reportPeriod";

/** Withdrawals that actually moved money (or still may); failed/rejected requests do not close a period. */
const EFFECTIVE_WITHDRAWAL_STATUSES = ["PENDING", "APPROVED", "COMPLETED"];

/**
 * Same as `getReportDateRange`, but also resolves `sinceLastWithdrawal`: from the exact instant
 * (date and time) of the latest effective withdrawal up to now, limited to the chosen unit or the
 * units the caller may see. With no withdrawal yet, the range is open.
 */
export async function resolveReportDateRange(
	prisma: PrismaInstance,
	companyId: string | null,
	query: Pick<GetReportsQuery, "endDate" | "period" | "startDate" | "unitId">,
	now = new Date(),
	timeZone?: string,
	permittedUnitIds?: string[],
): Promise<{ since: Date | undefined; until: Date | undefined }> {
	const { endDate, period, startDate, unitId } = query;
	if (timeZone !== undefined && timeZone !== "" && !isValidTimeZone(timeZone))
		throw new DomainError(ReportErrors.INVALID_REPORT_TIME_ZONE);
	for (const value of [startDate, endDate])
		if (value !== undefined && !isValidDateOnly(value))
			throw new DomainError(ReportErrors.INVALID_REPORT_DATE);
	if (startDate && endDate && startDate > endDate) throw new DomainError(ReportErrors.INVALID_REPORT_DATE);
	if (period !== "sinceLastWithdrawal" || (startDate && endDate))
		return getReportDateRange(period, startDate, endDate, now, timeZone);

	const last = await prisma.withdrawal.findFirst({
		orderBy: { createdAt: "desc" },
		select: { createdAt: true },
		where: {
			...(companyId ? { companyId } : {}),
			status: { in: EFFECTIVE_WITHDRAWAL_STATUSES },
			...(unitId ? { unitId } : permittedUnitIds ? { unitId: { in: permittedUnitIds } } : {}),
		},
	});
	return { since: last?.createdAt, until: undefined };
}
