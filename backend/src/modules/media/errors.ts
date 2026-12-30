import { createEnumFromArray } from "@hyoretsu/utils";
import { StatusCodes } from "http-status-codes";

export const MediaErrors = createEnumFromArray(["INVALID_IMAGE", "UNSUPPORTED_MEDIA_TYPE"]);

export const MediaErrorsStatusCodes: Record<keyof typeof MediaErrors, StatusCodes> = {
	INVALID_IMAGE: StatusCodes.UNPROCESSABLE_ENTITY,
	UNSUPPORTED_MEDIA_TYPE: StatusCodes.UNPROCESSABLE_ENTITY,
};
