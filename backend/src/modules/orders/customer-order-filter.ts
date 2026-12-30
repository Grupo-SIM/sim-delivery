import type { Prisma } from "sql";

/** Payment statuses that mean the order was paid, including after a (partial) refund. */
const PAID_PAYMENT_STATUSES = ["confirmed", "partially_refunded", "refunded"];

/** Excludes orders cancelled before a payment was confirmed from customer-facing data. Paid and refunded orders stay. */
export const customerOrderFilter: Prisma.OrderWhereInput = {
	NOT: {
		OR: [
			{ status: "falta_de_pagamento" },
			{
				AND: [
					{ status: "cancelado" },
					{
						OR: [
							{ payment: { is: null } },
							{ payment: { is: { status: { notIn: PAID_PAYMENT_STATUSES } } } },
						],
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
