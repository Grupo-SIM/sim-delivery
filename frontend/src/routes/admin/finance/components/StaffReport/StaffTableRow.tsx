import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { LuChevronDown, LuChevronUp } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { StaffOrdersTable } from "./StaffOrdersTable";
import type { StaffRow, StaffVariant } from "./types";

interface StaffTableRowProps {
	formatCents: (value: number) => string;
	formatMinutes: (value: number | null) => string;
	row: StaffRow;
	variant: StaffVariant;
}

export function StaffTableRow({ formatCents, formatMinutes, row, variant }: StaffTableRowProps) {
	const { t } = useTranslation();
	const [expanded, setExpanded] = useState(false);
	const label = t(expanded ? "admin.reports.finance.staff.collapse" : "admin.reports.finance.staff.expand");

	return (
		<Fragment>
			<tr className="border-border/60 border-b last:border-0">
				<td className="p-3 font-medium">{row.userName}</td>
				<td className="p-3 text-right">{row.orderCount}</td>
				<td className="p-3 text-right">{formatCents(row.totalCents)}</td>
				{variant === "couriers" && <td className="p-3 text-right">{formatCents(row.deliveryFeeCents)}</td>}
				<td className="p-3 text-right">{formatMinutes(row.averageMinutes)}</td>
				<td className="p-3 text-right">{formatMinutes(row.fastestMinutes)}</td>
				<td className="p-3 text-right">{formatMinutes(row.slowestMinutes)}</td>
				<td className="p-3 text-right">{row.canceledOrderCount}</td>
				<td className="p-3 text-right">
					<Button
						aria-expanded={expanded}
						aria-label={label}
						onClick={() => setExpanded(value => !value)}
						size="icon"
						title={label}
						type="button"
						variant="outline"
					>
						{expanded ? <LuChevronUp className="size-4" /> : <LuChevronDown className="size-4" />}
					</Button>
				</td>
			</tr>
			{expanded && (
				<tr className="border-border/60 border-b bg-muted/30">
					<td className="p-3" colSpan={variant === "couriers" ? 9 : 8}>
						<StaffOrdersTable
							formatCents={formatCents}
							formatMinutes={formatMinutes}
							orders={row.orders}
							variant={variant}
						/>
					</td>
				</tr>
			)}
		</Fragment>
	);
}
