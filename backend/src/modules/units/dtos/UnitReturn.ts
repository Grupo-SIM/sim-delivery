import { t } from "elysia";
import { UnitPlain } from "sql/typebox";

const { metaCapiToken: _metaCapiToken, ...publicUnitProperties } = UnitPlain.properties;

/** Public shape of a unit, reused across unit endpoints. Never exposes `metaCapiToken`. */
export const UnitReturn = t.Object({ ...publicUnitProperties, hasMetaCapiToken: t.Boolean() });
export type UnitReturn = typeof UnitReturn.static;

export const UnitListReturn = t.Array(UnitReturn);
export type UnitListReturn = typeof UnitListReturn.static;

/** A unit plus its computed open/closed status (docs/04) and `incomplete` flag (missing the own CNPJ the company settings require), used by the list endpoint. */
export const UnitWithStatusReturn = t.Object({
	...publicUnitProperties,
	hasMetaCapiToken: t.Boolean(),
	incomplete: t.Boolean(),
	isOpenNow: t.Boolean(),
});
export type UnitWithStatusReturn = typeof UnitWithStatusReturn.static;

export const UnitWithStatusListReturn = t.Array(UnitWithStatusReturn);
export type UnitWithStatusListReturn = typeof UnitWithStatusListReturn.static;
