import { useState } from "react";
import { useTranslation } from "react-i18next";
import { LuMapPin } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/Checkbox";
import { EmptyState } from "@/components/ui/EmptyState";
import { NumericInput } from "@/components/ui/NumericInput";
import { ScrollArea } from "@/components/ui/ScrollArea";
import type { GetNeighborhoods200 } from "@/lib/api";
import { NeighborhoodCatalogModal } from "./NeighborhoodCatalogModal";

export interface NeighborhoodFeeRow {
	enabled: boolean;
	etaMinutes: number;
	feeReais: number;
}

export type NeighborhoodFeeRows = Record<string, NeighborhoodFeeRow>;

export const emptyNeighborhoodFeeRow: NeighborhoodFeeRow = { enabled: false, etaMinutes: 0, feeReais: 0 };

interface UnitNeighborhoodFeesProps {
	city: string | null;
	/** Exclusion mode: checked neighborhoods are the ones NOT served; fee/time inputs are hidden. */
	exclusive?: boolean;
	neighborhoods: GetNeighborhoods200;
	onChange: (neighborhoodId: string, patch: Partial<NeighborhoodFeeRow>) => void;
	rows: NeighborhoodFeeRows;
	state: string | null;
}

/** Per-neighborhood fixed fee and delivery time for one unit (or, in exclusion mode, the neighborhoods the
 * unit does not serve), taken from the shared catalog of the unit's city. */
export function UnitNeighborhoodFees({
	city,
	exclusive = false,
	neighborhoods,
	onChange,
	rows,
	state,
}: UnitNeighborhoodFeesProps) {
	const { t } = useTranslation();
	const [catalogOpen, setCatalogOpen] = useState(false);

	return (
		<div className="space-y-3">
			<div className="flex items-center justify-between gap-2">
				<p className="text-muted-foreground text-sm">
					{exclusive
						? t("admin.units.neighborhoods.descriptionExclusive")
						: t("admin.units.neighborhoods.description")}
				</p>
				<Button onClick={() => setCatalogOpen(true)} size="sm" type="button" variant="outline">
					<LuMapPin className="h-4 w-4" />
					{t("admin.units.neighborhoods.manage")}
				</Button>
			</div>

			{neighborhoods.length === 0 ? (
				<EmptyState
					description={t("admin.units.neighborhoods.emptyHint")}
					title={t("admin.units.neighborhoods.empty")}
				/>
			) : (
				<ScrollArea className="max-h-96 overflow-y-auto">
					<ul className="divide-y divide-border rounded-md border border-border">
						{neighborhoods.map(neighborhood => {
							const row = rows[neighborhood.id] ?? emptyNeighborhoodFeeRow;
							return (
								<li
									className={
										exclusive
											? "grid grid-cols-[auto_1fr] items-center gap-3 px-3 py-2"
											: "grid grid-cols-[auto_1fr_7rem_6rem] items-center gap-3 px-3 py-2"
									}
									key={neighborhood.id}
								>
									<Checkbox
										aria-label={
											exclusive
												? t("admin.units.neighborhoods.excludeAria", { name: neighborhood.name })
												: neighborhood.name
										}
										checked={row.enabled}
										onChange={event => onChange(neighborhood.id, { enabled: event.currentTarget.checked })}
									/>
									<span className="truncate text-sm">{neighborhood.name}</span>
									{!exclusive && (
										<>
											<NumericInput
												aria-label={t("admin.units.neighborhoods.fee")}
												decimalScale={2}
												decimalSeparator=","
												disabled={!row.enabled}
												onValueChange={({ floatValue }) => onChange(neighborhood.id, { feeReais: floatValue ?? 0 })}
												placeholder="R$ 7,00"
												prefix="R$ "
												thousandSeparator="."
												value={row.feeReais}
											/>
											<NumericInput
												aria-label={t("admin.units.neighborhoods.eta")}
												decimalScale={0}
												disabled={!row.enabled}
												onValueChange={({ floatValue }) => onChange(neighborhood.id, { etaMinutes: floatValue ?? 0 })}
												placeholder="30"
												suffix=" min"
												value={row.etaMinutes}
											/>
										</>
									)}
								</li>
							);
						})}
					</ul>
				</ScrollArea>
			)}

			<NeighborhoodCatalogModal city={city} isOpen={catalogOpen} onClose={() => setCatalogOpen(false)} state={state} />
		</div>
	);
}
