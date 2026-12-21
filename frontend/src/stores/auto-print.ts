import { create } from "zustand";
import { persist } from "zustand/middleware";

const MAX_PRINTED_IDS = 500;

interface AutoPrintState {
	printedIds: string[];
	/** Printers that each receive every new order's receipts; auto-print is on while at least one is selected. */
	printers: string[];
	/** Unit whose orders this station prints; empty only until the first unit is picked. */
	unitId: string;
	markPrinted: (ids: string[]) => void;
	setPrinters: (printers: string[]) => void;
	setUnitId: (unitId: string) => void;
}

/** Per-device auto-print settings plus the orders already printed, so reloads never reprint. */
export const useAutoPrintStore = create<AutoPrintState>()(
	persist(
		set => ({
			markPrinted: ids =>
				set(state => ({
					printedIds: [...new Set([...state.printedIds, ...ids])].slice(-MAX_PRINTED_IDS),
				})),
			printedIds: [],
			printers: [],
			setPrinters: printers => set({ printers }),
			setUnitId: unitId => set({ unitId }),
			unitId: "",
		}),
		{
			migrate: persisted => {
				const { enabled, printer, ...rest } = persisted as { enabled?: boolean; printer?: string; printers?: string[] };
				// Auto-print used to be a separate toggle: stations that left it off keep it off (no printers).
				const printers = enabled === false ? [] : (rest.printers ?? (printer ? [printer] : []));
				return { ...rest, printers } as AutoPrintState;
			},
			name: "auto-print",
			version: 2,
		},
	),
);
