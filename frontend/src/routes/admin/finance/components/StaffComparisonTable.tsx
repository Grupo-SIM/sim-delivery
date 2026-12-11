import { useTranslation } from "react-i18next";
import { DataTable } from "@/components/ui/DataTable";
import { Skeleton } from "@/components/ui/Skeleton";

interface StaffRow {
	averageMinutes: number | null;
	canceledOrderCount: number;
	netRevenueCents: number;
	orderCount: number;
	userId: string;
	userName: string;
}

interface StaffComparisonTableProps {
	formatCents: (value: number) => string;
	isPending: boolean;
	rows: StaffRow[];
	/** Which assigned staff role the table groups by. */
	variant: "cooks" | "couriers";
}

export function StaffComparisonTable({ formatCents, isPending, rows, variant }: StaffComparisonTableProps) {
	const { t } = useTranslation();
	const base = `admin.reports.finance.staff.${variant}` as const;

	return (
		<section>
			<h2 className="mb-3 font-semibold text-base">{t(`${base}.title`)}</h2>
			<DataTable>
				<thead>
					<tr className="border-border border-b text-left text-muted-foreground">
						<th className="p-3">{t(`${base}.name`)}</th>
						<th className="p-3 text-right">{t("admin.reports.finance.staff.columns.orders")}</th>
						<th className="p-3 text-right">{t("admin.reports.finance.staff.columns.revenue")}</th>
						<th className="p-3 text-right">{t(`${base}.averageTime`)}</th>
						<th className="p-3 text-right">{t("admin.reports.finance.staff.columns.canceled")}</th>
					</tr>
				</thead>
				<tbody>
					{isPending ? (
						<tr>
							<td className="p-3" colSpan={5}>
								<Skeleton className="h-4 w-full" />
							</td>
						</tr>
					) : rows.length === 0 ? (
						<tr>
							<td className="p-8 text-center text-muted-foreground" colSpan={5}>
								{t("admin.reports.empty")}
							</td>
						</tr>
					) : (
						rows.map(row => (
							<tr className="border-border/60 border-b last:border-0" key={row.userId}>
								<td className="p-3 font-medium">{row.userName}</td>
								<td className="p-3 text-right">{row.orderCount}</td>
								<td className="p-3 text-right">{formatCents(row.netRevenueCents)}</td>
								<td className="p-3 text-right">
									{row.averageMinutes === null
										? "—"
										: t("admin.reports.finance.staff.minutes", { count: Math.round(row.averageMinutes) })}
								</td>
								<td className="p-3 text-right">{row.canceledOrderCount}</td>
							</tr>
						))
					)}
				</tbody>
			</DataTable>
		</section>
	);
}
