import { t } from "elysia";

/** One neighborhood of a unit: served with its own fee (cents) and time range (minutes), or `excluded`
 * (never served; fee and time ignored). */
export const UnitNeighborhoodItem = t.Object({
	etaMaxMinutes: t.Optional(t.Nullable(t.Integer({ minimum: 0 }))),
	etaMinMinutes: t.Optional(t.Nullable(t.Integer({ minimum: 0 }))),
	excluded: t.Optional(t.Boolean()),
	fee: t.Integer({ minimum: 0 }),
	neighborhoodId: t.String({ minLength: 1 }),
});
export type UnitNeighborhoodItem = typeof UnitNeighborhoodItem.static;

/** Body for replacing a unit's whole set of neighborhood fees in one request. */
export const SetUnitNeighborhoodsBody = t.Object({ neighborhoods: t.Array(UnitNeighborhoodItem) });
export type SetUnitNeighborhoodsBody = typeof SetUnitNeighborhoodsBody.static;
