import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { CustomMultiSelect } from "@/components/ui/CustomMultiSelect";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { useNativePrinters } from "@/hooks/use-native-printers";
import { useGetUnits } from "@/lib/api";
import { canPrintNatively } from "@/lib/native-printer";
import { showToast, useAutoPrintStore } from "@/stores";
import { NetworkPrinterControls } from "./NetworkPrinterControls";

/** Desktop-only: picks the unit and the printers that silently print every new order (none selected = off). */
export function AutoPrintControls() {
	const { t } = useTranslation();
	const { printers: selected, removeNetworkPrinter, setPrinters, setUnitId, unitId } = useAutoPrintStore();
	const unitsQuery = useGetUnits();
	const units = unitsQuery.data ?? [];
	const { isSuccess, printers } = useNativePrinters();

	// Fixed per station (the printer is physical), independent from the board filter: always one real unit.
	useEffect(() => {
		if (units.length === 0 || units.some(unit => unit.id === unitId)) return;
		setUnitId(units[0].id);
	}, [setUnitId, unitId, units]);

	if (!canPrintNatively()) return null;

	function handleChange(next: string[]) {
		setPrinters(next);
		if ((selected.length === 0) !== (next.length === 0)) {
			showToast(t(next.length > 0 ? "admin.orders.autoPrint.enabled" : "admin.orders.autoPrint.disabled"), "info");
		}
	}

	return (
		<div className="space-y-3">
		<div className="flex flex-wrap items-end gap-3">
			<div className="space-y-1">
				<span className="font-medium text-sm">{t("admin.orders.autoPrint.unit")}</span>
				<CustomSelect
					ariaLabel={t("admin.orders.autoPrint.unit")}
					onChange={setUnitId}
					options={units.map(unit => ({ label: unit.name, value: unit.id }))}
					value={unitId}
				/>
			</div>
			<div className="min-w-48 space-y-1">
				<span className="font-medium text-sm">{t("admin.orders.autoPrint.printers")}</span>
				<CustomMultiSelect
					ariaLabel={t("admin.orders.autoPrint.printers")}
					isRemovable={name => name.startsWith("net:")}
					onChange={handleChange}
					onRemove={removeNetworkPrinter}
					options={printers.map(item => ({ label: item.label, value: item.name }))}
					placeholder={isSuccess && printers.length === 0 ? t("admin.orders.autoPrint.noPrinter") : undefined}
					removeLabel={t("admin.orders.autoPrint.network.remove")}
					value={selected}
				/>
			</div>
		</div>
		<NetworkPrinterControls />
		</div>
	);
}
