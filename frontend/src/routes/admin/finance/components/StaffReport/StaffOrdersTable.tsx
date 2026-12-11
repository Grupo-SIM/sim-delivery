import { useTranslation } from "react-i18next";
import type { StaffOrder, StaffVariant } from "./types";

interface StaffOrdersTableProps {
	formatCents: (value: number) => string;
	formatMinutes: (value: number | null) => string;
	orders: StaffOrder[];
	variant: StaffVariant;
}

export function StaffOrdersTable({ formatCents, formatMinutes, orders, variant }: StaffOrdersTableProps) {
	const { t } = useTranslation();

	return (
		<table className="w-full text-sm">
			<thead>
				<tr className="border-border border-b text-left text-muted-foreground">
					<th className="p-2">{t("admin.reports.finance.staff.orders.order")}</th>
					<th className="p-2">{t("admin.reports.finance.staff.orders.date")}</th>
					<th className="p-2">{t("admin.reports.finance.staff.orders.destination")}</th>
					<th className="p-2 text-right">{t("admin.reports.finance.staff.orders.value")}</th>
					<th className="p-2 text-right">{t("admin.reports.finance.staff.orders.deliveryFee")}</th>
					<th className="p-2 text-right">{t(`admin.reports.finance.staff.${variant}.time`)}</th>
				</tr>
			</thead>
			<tbody>
				{orders.map(order => (
					<tr className="border-border/60 border-b last:border-0" key={order.orderId}>
						<td className="p-2 font-medium">#{order.displayNumber}</td>
						<td className="p-2">
							{new Date(order.createdAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}
						</td>
						<td className="p-2">{order.destination ?? t("admin.reports.finance.staff.orders.pickup")}</td>
						<td className="p-2 text-right">{formatCents(order.totalCents)}</td>
						<td className="p-2 text-right">{formatCents(order.deliveryFeeCents)}</td>
						<td className="p-2 text-right">{formatMinutes(order.minutes)}</td>
					</tr>
				))}
			</tbody>
		</table>
	);
}
