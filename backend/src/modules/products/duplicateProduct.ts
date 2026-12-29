import { DomainError } from "@/shared/errors";
import { ProductErrors } from "./errors";

/** Rethrows a failed write of a product, naming the case where the company already has one with the same slug. */
export function rethrowProductWrite(error: unknown): never {
	if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002")
		throw new DomainError(ProductErrors.PRODUCT_ALREADY_EXISTS);
	throw error;
}
