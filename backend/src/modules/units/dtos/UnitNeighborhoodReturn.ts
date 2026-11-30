import { t } from "elysia";
import { UnitNeighborhoodPlain } from "sql/typebox";

export const UnitNeighborhoodReturn = UnitNeighborhoodPlain;
export type UnitNeighborhoodReturn = typeof UnitNeighborhoodReturn.static;

export const UnitNeighborhoodListReturn = t.Array(UnitNeighborhoodReturn);
export type UnitNeighborhoodListReturn = typeof UnitNeighborhoodListReturn.static;
