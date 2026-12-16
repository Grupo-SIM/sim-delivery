import { t } from "elysia";
import { AvailabilityWindowFields } from "@/shared/availabilityWindow";

/** Hex color like "#22c55e" (6-digit, leading #). */
const Color = t.String({ pattern: "^#[0-9a-fA-F]{6}$" });

/** Editable tag fields shared by create (required name) and update (all optional). */
const fields = {
	...AvailabilityWindowFields,
	color: t.Optional(Color),
};

export const CreateTagBody = t.Object({ ...fields, name: t.String({ minLength: 1 }) });
export type CreateTagBody = typeof CreateTagBody.static;

export const UpdateTagBody = t.Object({ ...fields, name: t.Optional(t.String({ minLength: 1 })) });
export type UpdateTagBody = typeof UpdateTagBody.static;

export const ListTagsQuery = t.Object({
	/** Counts only the products offered by this unit. */
	unitId: t.Optional(t.String()),
});
export type ListTagsQuery = typeof ListTagsQuery.static;
