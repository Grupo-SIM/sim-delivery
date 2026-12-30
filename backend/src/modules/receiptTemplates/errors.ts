import { createEnumFromArray } from "@hyoretsu/utils";
import { StatusCodes } from "http-status-codes";

export const ReceiptTemplateErrors = createEnumFromArray(["INVALID_RECEIPT_TEMPLATE"]);

export const ReceiptTemplateErrorsStatusCodes: Record<keyof typeof ReceiptTemplateErrors, StatusCodes> = {
	INVALID_RECEIPT_TEMPLATE: StatusCodes.UNPROCESSABLE_ENTITY,
};
