import { DomainError } from "@/shared/errors";
import { NeighborhoodErrors } from "./errors";

export interface ZipCodeRange {
	zipCodeEnd: string;
	zipCodeStart: string;
}

/** Whether a CEP (8 digits) falls inside the inclusive range. Fixed-width digit strings compare numerically. */
export function zipCodeInRange(range: ZipCodeRange, zipCode: string): boolean {
	return zipCode >= range.zipCodeStart && zipCode <= range.zipCodeEnd;
}

/** Throws unless the range starts at or before where it ends. */
export function assertValidZipCodeRange(range: ZipCodeRange): void {
	if (range.zipCodeStart > range.zipCodeEnd) {
		throw new DomainError(NeighborhoodErrors.INVALID_ZIP_CODE_RANGE);
	}
}
