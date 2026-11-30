import { t } from "elysia";

export const FreightSimulateBody = t.Object({
	latitude: t.Optional(t.Number()),
	longitude: t.Optional(t.Number()),
	/** Customer address neighborhood/CEP, used when the unit charges by neighborhood. */
	neighborhood: t.Optional(t.Nullable(t.String())),
	slug: t.String({ minLength: 1 }),
	unitId: t.String({ minLength: 1 }),
	zipCode: t.Optional(t.Nullable(t.String())),
});
export type FreightSimulateBody = typeof FreightSimulateBody.static;

export const FreightSimulateReturn = t.Object({
	deliveryFee: t.Integer(),
	distanceKm: t.Optional(t.Number()),
	etaMaxMinutes: t.Optional(t.Integer()),
	etaMinMinutes: t.Optional(t.Integer()),
	neighborhood: t.Optional(t.String()),
});
export type FreightSimulateReturn = typeof FreightSimulateReturn.static;
