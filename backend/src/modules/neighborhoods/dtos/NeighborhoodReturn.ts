import { t } from "elysia";
import { NeighborhoodPlain } from "sql/typebox";

export const NeighborhoodReturn = NeighborhoodPlain;
export type NeighborhoodReturn = typeof NeighborhoodReturn.static;

export const NeighborhoodListReturn = t.Array(NeighborhoodReturn);
export type NeighborhoodListReturn = typeof NeighborhoodListReturn.static;

/** Best-effort base CEP for a neighborhood name; `zipCode` is null when none was found. */
export const NeighborhoodZipCodeSuggestionReturn = t.Object({ zipCode: t.Nullable(t.String()) });
export type NeighborhoodZipCodeSuggestionReturn = typeof NeighborhoodZipCodeSuggestionReturn.static;
