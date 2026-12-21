import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/Checkbox";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { useGetUnits } from "@/lib/api";
import { canPrintNatively, listNativePrinters } from "@/lib/native-printer";
import { showToast, useAutoPrintStore } from "@/stores";

/** Desktop-only: toggles silent receipt printing for new orders and picks the printer. */
export function AutoPrintControls() {
	const { t } = useTranslation();
	const { enabled, printers: selected, setEnabled, setPrinters, setUnitId, unitId } = useAutoPrintStore();
	const unitsQuery = useGetUnits();
	const units = unitsQuery.data ?? [];
	const printersQuery = useQuery({ enabled: canPrintNatively(), queryFn: listNativePrinters, queryKey: ["native-printers"] });
	const printers = printersQuery.data ?? [];

	// Fixed per station (the printer is physical), independent from the board filter: always one real unit.
	useEffect(() => {
		if (units.length === 0 || units.some(unit => unit.id === unitId)) return;
		setUnitId(units[0].id);
	}, [setUnitId, unitId, units]);

	if (!canPrintNatively()) return null;

	const effectivePrinters = selected.length > 0 ? selected : printers.filter(item => item.isDefault).map(item => item.name);

	function togglePrinter(name: string, checked: boolean) {
		const next = checked ? [...new Set([...effectivePrinters, name])] : effectivePrinters.filter(item => item !== name);
		setPrinters(next);
		if (next.length === 0 && enabled) setEnabled(false);
	}

	function handleToggle(checked: boolean) {
		if (checked && effectivePrinters.length === 0) {
			showToast(t("admin.orders.autoPrint.noPrinter"), "negative");
			return;
		}
		if (checked && selected.length === 0) setPrinters(effectivePrinters);
		setEnabled(checked);
		showToast(t(checked ? "admin.orders.autoPrint.enabled" : "admin.orders.autoPrint.disabled"), "info");
	}

	return (
		<div className="space-y-3">
			<div className="flex flex-wrap items-end gap-3">
				<div className="space-y-1">
					<span className="font-medium text-sm">{t("admin.orders.autoPrint.unit")}</span>
					<CustomSelect
						ariaLabel={t("admin.orders.autoPrint.unit")}
						onChange={setUnitId}
						options={[
							...units.map(unit => ({ label: unit.name, value: unit.id })),
						]}
						value={unitId}
					/>
				</div>
				<fieldset className="space-y-1">
					<legend className="font-medium text-sm">{t("admin.orders.autoPrint.printers")}</legend>
					<div className="flex flex-wrap gap-x-4 gap-y-1">
						{printers.map(item => (
							<div className="flex cursor-pointer items-center gap-2 text-sm" key={item.name}>
								<Checkbox
									checked={effectivePrinters.includes(item.name)}
									id={`auto-print-printer-${item.name}`}
									onChange={event => togglePrinter(item.name, event.currentTarget.checked)}
								/>
								<label className="cursor-pointer" htmlFor={`auto-print-printer-${item.name}`}>
									{item.name}
								</label>
							</div>
						))}
					</div>
				</fieldset>
			</div>
			<div className="flex cursor-pointer items-center gap-2 text-sm">
				<Checkbox
					aria-label={t("admin.orders.autoPrint.label")}
					checked={enabled}
					id="auto-print"
					onChange={event => handleToggle(event.currentTarget.checked)}
				/>
				<label className="cursor-pointer whitespace-nowrap" htmlFor="auto-print">
					{t("admin.orders.autoPrint.label")}
				</label>
			</div>
		</div>
	);
}
