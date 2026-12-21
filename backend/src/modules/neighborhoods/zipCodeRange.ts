import { DomainError } from "@/shared/errors";
import { NeighborhoodErrors } from "./errors";

export interface ZipCodeRange {
	zipCodeEnd?: string | null;
	zipCodeStart?: string | null;
}

/** Whether a CEP (8 digits) falls inside the inclusive range. Fixed-width digit strings compare numerically.
 * A neighborhood without a range never matches by CEP. */
export function zipCodeInRange(range: ZipCodeRange, zipCode: string): boolean {
	return !!range.zipCodeStart && !!range.zipCodeEnd && zipCode >= range.zipCodeStart && zipCode <= range.zipCodeEnd;
}

/** Throws unless the range is empty, or has both bounds with the start at or before the end. */
export function assertValidZipCodeRange(range: ZipCodeRange): void {
	if (!range.zipCodeStart !== !range.zipCodeEnd || (range.zipCodeStart && range.zipCodeEnd && range.zipCodeStart > range.zipCodeEnd)) {
		throw new DomainError(NeighborhoodErrors.INVALID_ZIP_CODE_RANGE);
	}
}
