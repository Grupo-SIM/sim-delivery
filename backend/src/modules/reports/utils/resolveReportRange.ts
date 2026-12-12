import type { PrismaInstance } from "@/shared/infra/sql";
import type { GetReportsQuery } from "../dtos";
import { getReportDateRange } from "./reportPeriod";

/** Withdrawals that actually moved money (or still may); failed/rejected requests do not close a period. */
const EFFECTIVE_WITHDRAWAL_STATUSES = ["PENDING", "APPROVED", "COMPLETED"];

/**
 * Same as `getReportDateRange`, but also resolves `sinceLastWithdrawal`: from the exact instant
 * (date and time) of the latest effective withdrawal up to now. With no withdrawal yet, the range is open.
 */
export async function resolveReportDateRange(
	prisma: PrismaInstance,
	companyId: string | null,
	query: Pick<GetReportsQuery, "endDate" | "period" | "startDate" | "unitId">,
	now = new Date(),
	timeZone?: string,
): Promise<{ since: Date | undefined; until: Date | undefined }> {
	const { endDate, period, startDate, unitId } = query;
	if (period !== "sinceLastWithdrawal" || (startDate && endDate))
		return getReportDateRange(period, startDate, endDate, now, timeZone);

	const last = await prisma.withdrawal.findFirst({
		orderBy: { createdAt: "desc" },
		select: { createdAt: true },
		where: {
			...(companyId ? { companyId } : {}),
			status: { in: EFFECTIVE_WITHDRAWAL_STATUSES },
			...(unitId ? { unitId } : {}),
		},
	});
	return { since: last?.createdAt, until: undefined };
}
