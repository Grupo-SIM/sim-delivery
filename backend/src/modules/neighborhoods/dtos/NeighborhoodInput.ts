import { t } from "elysia";

/** Editable neighborhood fields. `zipCode` is the neighborhood's base CEP (8 digits). */
const fields = {
	name: t.String({ minLength: 1 }),
	zipCode: t.String({ pattern: "^[0-9]{8}$" }),
};

export const CreateNeighborhoodBody = t.Object(fields);
export type CreateNeighborhoodBody = typeof CreateNeighborhoodBody.static;

export const UpdateNeighborhoodBody = t.Object({
	name: t.Optional(fields.name),
	zipCode: t.Optional(fields.zipCode),
});
export type UpdateNeighborhoodBody = typeof UpdateNeighborhoodBody.static;
