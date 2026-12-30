import { createEnumFromArray } from "@hyoretsu/utils";
import { StatusCodes } from "http-status-codes";

export const ReportErrors = createEnumFromArray(["INVALID_REPORT_DATE", "INVALID_REPORT_TIME_ZONE"]);

export const ReportErrorsStatusCodes: Record<keyof typeof ReportErrors, StatusCodes> = {
	INVALID_REPORT_DATE: StatusCodes.UNPROCESSABLE_ENTITY,
	INVALID_REPORT_TIME_ZONE: StatusCodes.UNPROCESSABLE_ENTITY,
};
