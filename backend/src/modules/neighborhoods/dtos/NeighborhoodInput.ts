import { t } from "elysia";

/** Editable neighborhood fields. `zipCode` is the neighborhood's base CEP (8 digits). */
const fields = {
	name: t.String({ minLength: 1 }),
	zipCode: t.String({ pattern: "^[0-9]{8}$" }),
};

/** `city`/`state` pick one of the company's unit cities; omitted, the oldest unit's city is used. */
export const CreateNeighborhoodBody = t.Object({
	...fields,
	city: t.Optional(t.String({ minLength: 1 })),
	state: t.Optional(t.String({ minLength: 1 })),
});
export type CreateNeighborhoodBody = typeof CreateNeighborhoodBody.static;

export const UpdateNeighborhoodBody = t.Object({
	name: t.Optional(fields.name),
	zipCode: t.Optional(fields.zipCode),
});
export type UpdateNeighborhoodBody = typeof UpdateNeighborhoodBody.static;
