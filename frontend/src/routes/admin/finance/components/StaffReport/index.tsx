import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/DataTable";
import { Skeleton } from "@/components/ui/Skeleton";
import { cn } from "@/lib/utils";
import { StaffTableRow } from "./StaffTableRow";
import type { StaffRow, StaffVariant } from "./types";

interface StaffReportProps {
	cooks: StaffRow[];
	couriers: StaffRow[];
	formatCents: (value: number) => string;
	isPending: boolean;
}

const VARIANTS: StaffVariant[] = ["couriers", "cooks"];

export function StaffReport({ cooks, couriers, formatCents, isPending }: StaffReportProps) {
	const { t } = useTranslation();
	const [variant, setVariant] = useState<StaffVariant>("couriers");
	const rows = variant === "couriers" ? couriers : cooks;
	const isCourier = variant === "couriers";
	const columnCount = isCourier ? 9 : 8;
	const base = `admin.reports.finance.staff.${variant}` as const;
	const formatMinutes = (value: number | null) =>
		value === null ? "—" : t("admin.reports.finance.staff.minutes", { count: Math.round(value) });

	return (
		<section className="space-y-3">
			<h2 className="font-semibold text-base">{t("admin.reports.finance.staff.title")}</h2>
			<div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-muted/40 p-1" role="tablist">
				{VARIANTS.map(key => (
					<Button
						aria-selected={variant === key}
						className={cn(
							"justify-center",
							variant === key && "border-primary bg-primary text-primary-foreground hover:bg-primary/90",
						)}
						key={key}
						onClick={() => setVariant(key)}
						role="tab"
						type="button"
						variant="outline"
					>
						{t(`admin.reports.finance.staff.${key}.tab`)}
					</Button>
				))}
			</div>
			<DataTable>
				<thead>
					<tr className="border-border border-b text-left text-muted-foreground">
						<th className="p-3">{t(`${base}.name`)}</th>
						<th className="p-3 text-right">{t("admin.reports.finance.staff.columns.orders")}</th>
						<th className="p-3 text-right">{t("admin.reports.finance.staff.columns.value")}</th>
						{isCourier && <th className="p-3 text-right">{t("admin.reports.finance.staff.columns.deliveryFee")}</th>}
						<th className="p-3 text-right">{t(`${base}.averageTime`)}</th>
						<th className="p-3 text-right">{t("admin.reports.finance.staff.columns.fastest")}</th>
						<th className="p-3 text-right">{t("admin.reports.finance.staff.columns.slowest")}</th>
						<th className="p-3 text-right">{t("admin.reports.finance.staff.columns.canceled")}</th>
						<th className="p-3" />
					</tr>
				</thead>
				<tbody>
					{isPending ? (
						<tr>
							<td className="p-3" colSpan={columnCount}>
								<Skeleton className="h-4 w-full" />
							</td>
						</tr>
					) : rows.length === 0 ? (
						<tr>
							<td className="p-8 text-center text-muted-foreground" colSpan={columnCount}>
								{t("admin.reports.empty")}
							</td>
						</tr>
					) : (
						rows.map(row => (
							<StaffTableRow
								formatCents={formatCents}
								formatMinutes={formatMinutes}
								key={row.userId}
								row={row}
								variant={variant}
							/>
						))
					)}
				</tbody>
			</DataTable>
		</section>
	);
}
