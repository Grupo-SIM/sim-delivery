import { t } from "elysia";

/** One neighborhood served by a unit, with its fixed fee (cents) and delivery time range (minutes). */
export const UnitNeighborhoodItem = t.Object({
	etaMaxMinutes: t.Optional(t.Nullable(t.Integer({ minimum: 0 }))),
	etaMinMinutes: t.Optional(t.Nullable(t.Integer({ minimum: 0 }))),
	fee: t.Integer({ minimum: 0 }),
	neighborhoodId: t.String({ minLength: 1 }),
});
export type UnitNeighborhoodItem = typeof UnitNeighborhoodItem.static;

/** Body for replacing a unit's whole set of neighborhood fees in one request. */
export const SetUnitNeighborhoodsBody = t.Object({ neighborhoods: t.Array(UnitNeighborhoodItem) });
export type SetUnitNeighborhoodsBody = typeof SetUnitNeighborhoodsBody.static;
