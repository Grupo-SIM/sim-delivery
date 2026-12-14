import { t } from "elysia";

const groupFields = {
	allowRepeatSelection: t.Optional(t.Boolean()),
	maxSelect: t.Optional(t.Nullable(t.Integer({ minimum: 1 }))),
	name: t.String({ minLength: 1 }),
	priceRule: t.Union([t.Literal("sum"), t.Literal("highest"), t.Literal("average")]),
	required: t.Optional(t.Boolean()),
	sortOrder: t.Optional(t.Integer({ minimum: 0 })),
};
export const CreateOptionGroupBody = t.Object(groupFields);
export type CreateOptionGroupBody = typeof CreateOptionGroupBody.static;
export const UpdateOptionGroupBody = t.Partial(CreateOptionGroupBody);
export type UpdateOptionGroupBody = typeof UpdateOptionGroupBody.static;

const optionFields = {
	available: t.Optional(t.Boolean()),
	description: t.Optional(t.String()),
	imageUrl: t.Optional(t.Nullable(t.String())),
	maxPerItem: t.Optional(t.Nullable(t.Integer({ minimum: 1 }))),
	name: t.String({ minLength: 1 }),
	priceDeltaCents: t.Integer(),
	sortOrder: t.Optional(t.Integer({ minimum: 0 })),
};
export const CreateOptionBody = t.Object(optionFields);
export type CreateOptionBody = typeof CreateOptionBody.static;
export const UpdateOptionBody = t.Partial(CreateOptionBody);
export type UpdateOptionBody = typeof UpdateOptionBody.static;

export const CopyOptionGroupBody = t.Object({
	sourceGroupId: t.String({ minLength: 1 }),
	sourceProductId: t.String({ minLength: 1 }),
});
export type CopyOptionGroupBody = typeof CopyOptionGroupBody.static;

const saveOptionFields = {
	...optionFields,
	id: t.Optional(t.String()),
};
const saveOptionGroupFields = {
	...groupFields,
	id: t.Optional(t.String()),
	options: t.Array(t.Object(saveOptionFields)),
};
export const SaveProductOptionGroupsBody = t.Object({
	groups: t.Array(t.Object(saveOptionGroupFields)),
});
export type SaveProductOptionGroupsBody = typeof SaveProductOptionGroupsBody.static;

const OptionReturn = t.Object({
	available: t.Boolean(),
	description: t.String(),
	groupId: t.String(),
	id: t.String(),
	imageUrl: t.Nullable(t.String()),
	maxPerItem: t.Nullable(t.Integer()),
	name: t.String(),
	popularity: t.Integer(),
	priceDeltaCents: t.Integer(),
	sortOrder: t.Integer(),
});
const OptionGroupReturn = t.Object({
	allowRepeatSelection: t.Boolean(),
	id: t.String(),
	maxSelect: t.Nullable(t.Integer()),
	name: t.String(),
	options: t.Array(OptionReturn),
	priceRule: t.String(),
	productId: t.String(),
	required: t.Boolean(),
	sortOrder: t.Integer(),
});
export const ProductOptionGroupsReturn = t.Array(OptionGroupReturn);
export type ProductOptionGroupsReturn = typeof ProductOptionGroupsReturn.static;

export const UpdateOptionAvailabilityBody = t.Object({
	available: t.Boolean(),
	/** Pauses the option only at this unit; omitted pauses it everywhere. */
	unitId: t.Optional(t.String()),
});
export type UpdateOptionAvailabilityBody = typeof UpdateOptionAvailabilityBody.static;

export const ListProductOptionGroupsQuery = t.Object({
	/** Resolves each option's availability as seen by this unit. */
	unitId: t.Optional(t.String()),
});
export type ListProductOptionGroupsQuery = typeof ListProductOptionGroupsQuery.static;
