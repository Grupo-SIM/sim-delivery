import { createEnumFromArray } from "@hyoretsu/utils";
import { StatusCodes } from "http-status-codes";

export const NeighborhoodErrors = createEnumFromArray([
	"NEIGHBORHOOD_NOT_FOUND",
	"NEIGHBORHOOD_NAME_TAKEN",
	"NO_COMPANY",
]);

export const NeighborhoodErrorsStatusCodes: Record<keyof typeof NeighborhoodErrors, StatusCodes> = {
	NEIGHBORHOOD_NAME_TAKEN: StatusCodes.CONFLICT,
	NEIGHBORHOOD_NOT_FOUND: StatusCodes.NOT_FOUND,
	NO_COMPANY: StatusCodes.BAD_REQUEST,
};
