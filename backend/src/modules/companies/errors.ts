import { createEnumFromArray } from "@hyoretsu/utils";
import { StatusCodes } from "http-status-codes";

export const CompanyErrors = createEnumFromArray([
	"COMPANY_HAS_HISTORY",
	"SLUG_TAKEN",
	"PACKAGE_NAME_TAKEN",
	"COMPANY_NOT_FOUND",
]);

export const CompanyErrorsStatusCodes: Record<keyof typeof CompanyErrors, StatusCodes> = {
	COMPANY_HAS_HISTORY: StatusCodes.CONFLICT,
	COMPANY_NOT_FOUND: StatusCodes.NOT_FOUND,
	PACKAGE_NAME_TAKEN: StatusCodes.CONFLICT,
	SLUG_TAKEN: StatusCodes.CONFLICT,
};
