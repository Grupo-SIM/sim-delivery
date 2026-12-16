import { t } from "elysia";

export const ListStaffQuery = t.Object({
	/** Only members assigned to this unit (the company owner stays listed). */
	unitId: t.Optional(t.String()),
});
export type ListStaffQuery = typeof ListStaffQuery.static;
