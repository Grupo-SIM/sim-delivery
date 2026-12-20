import { createEnumFromArray } from "@hyoretsu/utils";
import { StatusCodes } from "http-status-codes";

export const NeighborhoodErrors = createEnumFromArray([
	"NEIGHBORHOOD_IN_USE_BY_OTHER_COMPANY",
	"NEIGHBORHOOD_NOT_FOUND",
	"NEIGHBORHOOD_NAME_TAKEN",
	"NO_COMPANY",
	"NO_COMPANY_CITY",
]);

export const NeighborhoodErrorsStatusCodes: Record<keyof typeof NeighborhoodErrors, StatusCodes> = {
	NEIGHBORHOOD_IN_USE_BY_OTHER_COMPANY: StatusCodes.CONFLICT,
	NEIGHBORHOOD_NAME_TAKEN: StatusCodes.CONFLICT,
	NEIGHBORHOOD_NOT_FOUND: StatusCodes.NOT_FOUND,
	NO_COMPANY: StatusCodes.BAD_REQUEST,
	NO_COMPANY_CITY: StatusCodes.BAD_REQUEST,
};
