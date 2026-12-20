import { useState } from "react";
import { useTranslation } from "react-i18next";
import { LuMapPin } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/Checkbox";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { EmptyState } from "@/components/ui/EmptyState";
import { ScrollArea } from "@/components/ui/ScrollArea";
import type { GetNeighborhoods200 } from "@/lib/api";
import { DeliveryFeeRow, type DeliveryFeeValues } from "./DeliveryFeeRow";
import { NeighborhoodCatalogModal } from "./NeighborhoodCatalogModal";

/** A neighborhood fee band; `neighborhoodId` is empty until the neighborhood is picked. */
export interface NeighborhoodFeeEntry extends DeliveryFeeValues {
	neighborhoodId: string;
}

export const emptyNeighborhoodFeeEntry: NeighborhoodFeeEntry = {
	etaMaxMinutes: null,
	etaMinMinutes: null,
	feeReais: 0,
	neighborhoodId: "",
};

interface UnitNeighborhoodFeesProps {
	city: string | null;
	/** One fee band per neighborhood served with its own fee and time. */
	entries: NeighborhoodFeeEntry[];
	/** Neighborhoods the unit never serves, even when the flat fee covers everything else. */
	excludedIds: string[];
	neighborhoods: GetNeighborhoods200;
	onEntriesChange: (entries: NeighborhoodFeeEntry[]) => void;
	onExcludedChange: (ids: string[]) => void;
	state: string | null;
}

/** Neighborhood fees of one unit: fee bands with a neighborhood selector in place of the radius, plus a
 * checklist of neighborhoods that are not served. Neighborhoods in neither list use the flat fee. */
export function UnitNeighborhoodFees({
	city,
	entries,
	excludedIds,
	neighborhoods,
	onEntriesChange,
	onExcludedChange,
	state,
}: UnitNeighborhoodFeesProps) {
	const { t } = useTranslation();
	const [catalogOpen, setCatalogOpen] = useState(false);

	function updateEntry(index: number, patch: Partial<NeighborhoodFeeEntry>) {
		onEntriesChange(entries.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)));
	}

	// A neighborhood is either excluded or has its own fee, never both.
	const availableForExclusion = neighborhoods.filter(
		item => excludedIds.includes(item.id) || !entries.some(entry => entry.neighborhoodId === item.id),
	);

	function toggleExcluded(id: string, checked: boolean) {
		onExcludedChange(checked ? [...new Set([...excludedIds, id])] : excludedIds.filter(item => item !== id));
	}

	return (
		<div className="space-y-3">
			<div className="flex items-center justify-between gap-2">
				<p className="text-muted-foreground text-sm">{t("admin.units.neighborhoods.description")}</p>
				<Button onClick={() => setCatalogOpen(true)} size="sm" type="button" variant="outline">
					<LuMapPin className="h-4 w-4" />
					{t("admin.units.neighborhoods.manage")}
				</Button>
			</div>

			{availableForExclusion.length > 0 && (
				<div className="space-y-2">
					<span className="font-medium text-sm">{t("admin.units.neighborhoods.excludedTitle")}</span>
					<p className="text-muted-foreground text-xs">{t("admin.units.neighborhoods.excludedDescription")}</p>
					<ScrollArea className="max-h-72 overflow-y-auto">
						<ul className="divide-y divide-border rounded-md border border-border">
							{availableForExclusion.map(neighborhood => (
								<li className="grid grid-cols-[auto_1fr] items-center gap-3 px-3 py-2" key={neighborhood.id}>
										<Checkbox
											aria-label={t("admin.units.neighborhoods.excludeAria", { name: neighborhood.name })}
											checked={excludedIds.includes(neighborhood.id)}
											onChange={event => toggleExcluded(neighborhood.id, event.currentTarget.checked)}
										/>
										<span className="truncate text-sm">{neighborhood.name}</span>
									</li>
							))}
						</ul>
					</ScrollArea>
				</div>
			)}

			<div className="space-y-1">
				<span className="font-medium text-sm">{t("admin.units.neighborhoods.includedTitle")}</span>
				<p className="text-muted-foreground text-xs">{t("admin.units.neighborhoods.includedDescription")}</p>
			</div>
			<div className="space-y-3">
				{entries.map((entry, index) => (
					<DeliveryFeeRow
						etaMaxMinutes={entry.etaMaxMinutes}
						etaMinMinutes={entry.etaMinMinutes}
						feeReais={entry.feeReais}
						key={index}
						leading={
							<div className="min-w-44 flex-1 space-y-1">
								<span className="text-muted-foreground text-xs">{t("admin.units.neighborhoods.label")}</span>
								<CustomSelect
									ariaLabel={t("admin.units.neighborhoods.label")}
									onChange={neighborhoodId => updateEntry(index, { neighborhoodId })}
									options={neighborhoods
										.filter(
											item =>
												item.id === entry.neighborhoodId ||
												(!entries.some(other => other.neighborhoodId === item.id) &&
													!excludedIds.includes(item.id)),
										)
										.map(item => ({ label: item.name, value: item.id }))}
									placeholder={t("admin.units.neighborhoods.selectPlaceholder")}
									searchPlaceholder={t("admin.units.neighborhoods.searchPlaceholder")}
									searchable
									value={entry.neighborhoodId}
								/>
							</div>
						}
						onChange={patch => updateEntry(index, patch)}
						onRemove={() => onEntriesChange(entries.filter((_, i) => i !== index))}
					/>
				))}
			</div>
			{neighborhoods.length === 0 && (
				<EmptyState
					description={t("admin.units.neighborhoods.emptyHint")}
					title={t("admin.units.neighborhoods.empty")}
				/>
			)}
			<Button
				disabled={neighborhoods.length === 0}
				onClick={() => onEntriesChange([...entries, { ...emptyNeighborhoodFeeEntry }])}
				size="sm"
				type="button"
				variant="outline"
			>
				{t("admin.units.neighborhoods.addRow")}
			</Button>


			<NeighborhoodCatalogModal city={city} isOpen={catalogOpen} onClose={() => setCatalogOpen(false)} state={state} />
		</div>
	);
}
