import { t } from "elysia";
import { CompanyPlain } from "sql/typebox";

/** Shape of a company across its endpoints. The Meta token is write-only: not even its ciphertext leaves the server. */
export const CompanyReturn = t.Omit(CompanyPlain, ["metaCapiToken"]);
export type CompanyReturn = typeof CompanyReturn.static;

export const CompanyListReturn = t.Array(CompanyReturn);
export type CompanyListReturn = typeof CompanyListReturn.static;
