import { t } from "elysia";

/** Editable neighborhood fields. `zipCodeStart`..`zipCodeEnd` is the inclusive CEP range (8 digits each). */
const fields = {
	name: t.String({ minLength: 1 }),
	zipCodeEnd: t.String({ pattern: "^[0-9]{8}$" }),
	zipCodeStart: t.String({ pattern: "^[0-9]{8}$" }),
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
	zipCodeEnd: t.Optional(fields.zipCodeEnd),
	zipCodeStart: t.Optional(fields.zipCodeStart),
});
export type UpdateNeighborhoodBody = typeof UpdateNeighborhoodBody.static;
