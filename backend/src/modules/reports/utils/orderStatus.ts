/** Statuses counted as revenue across every report — mirrors the dashboard chart. */
export const COMPLETED = ["entregue", "retirado"];

/** The single cancellation status; kept as a constant so report queries read intention. */
export const CANCELLED = "cancelado";

/** Orders whose payment expired unconfirmed; reported separately from cancellations. */
export const UNPAID = "falta_de_pagamento";

/** Payment statuses whose money was received: such orders count as revenue even before being completed. */
export const PAID_PAYMENT_STATUSES = ["confirmed", "partially_refunded"];

/** Orders that count in reports: completed, or already paid and still alive (revenue is recognised on payment). */
export const COUNTED_ORDERS_WHERE = {
	OR: [
		{ status: { in: COMPLETED } },
		{ payment: { status: { in: PAID_PAYMENT_STATUSES } }, status: { notIn: [CANCELLED, UNPAID] } },
	],
};
