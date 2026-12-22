import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { LuX } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/Tooltip";
import { Checkbox } from "@/components/ui/Checkbox";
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

	function togglePrinter(name: string, checked: boolean) {
		const next = checked ? [...new Set([...selected, name])] : selected.filter(item => item !== name);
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
			<fieldset className="space-y-1">
				<legend className="font-medium text-sm">{t("admin.orders.autoPrint.printers")}</legend>
				<div className="flex flex-wrap gap-x-4 gap-y-1">
					{isSuccess && printers.length === 0 && (
						<span className="text-muted-foreground text-sm">{t("admin.orders.autoPrint.noPrinter")}</span>
					)}
					{printers.map(item => (
						<div className="flex cursor-pointer items-center gap-2 text-sm" key={item.name}>
							<Checkbox
								checked={selected.includes(item.name)}
								id={`auto-print-printer-${item.name}`}
								onChange={event => togglePrinter(item.name, event.currentTarget.checked)}
							/>
							<label className="cursor-pointer" htmlFor={`auto-print-printer-${item.name}`}>
								{item.label}
							</label>
							{item.name.startsWith("net:") && (
								<Tooltip content={t("admin.orders.autoPrint.network.remove")}>
									<Button
										aria-label={t("admin.orders.autoPrint.network.remove")}
										onClick={() => removeNetworkPrinter(item.name)}
										size="icon"
										type="button"
										variant="ghost"
									>
										<LuX aria-hidden className="size-4" />
									</Button>
								</Tooltip>
							)}
						</div>
					))}
				</div>
			</fieldset>
		</div>
		<NetworkPrinterControls />
		</div>
	);
}
