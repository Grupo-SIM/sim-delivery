import { t } from "elysia";
import { NeighborhoodPlain } from "sql/typebox";

export const NeighborhoodReturn = NeighborhoodPlain;
export type NeighborhoodReturn = typeof NeighborhoodReturn.static;

export const NeighborhoodListReturn = t.Array(NeighborhoodReturn);
export type NeighborhoodListReturn = typeof NeighborhoodListReturn.static;
