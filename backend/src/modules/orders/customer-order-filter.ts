import type { Prisma } from "sql";

/** Excludes orders cancelled before a payment was confirmed from customer-facing data. */
export const customerOrderFilter: Prisma.OrderWhereInput = {
	NOT: {
		OR: [
			{ status: "falta_de_pagamento" },
			{
				AND: [
					{ status: "cancelado" },
					{
						OR: [{ payment: { is: null } }, { payment: { is: { status: { not: "confirmed" } } } }],
					},
				],
			},
		],
	},
};

/** Customer-facing orders, optionally limited to the given units (admin unit scope). */
export function scopedCustomerOrderFilter(unitIds?: string[]): Prisma.OrderWhereInput {
	return unitIds ? { AND: [customerOrderFilter, { unitId: { in: unitIds } }] } : customerOrderFilter;
}
