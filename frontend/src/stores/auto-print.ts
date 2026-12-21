import { create } from "zustand";
import { persist } from "zustand/middleware";

const MAX_PRINTED_IDS = 500;

interface AutoPrintState {
	enabled: boolean;
	printedIds: string[];
	/** Printers that each receive every order's receipts. */
	printers: string[];
	/** Unit whose orders this station prints; empty only until the first unit is picked. */
	unitId: string;
	markPrinted: (ids: string[]) => void;
	setEnabled: (enabled: boolean) => void;
	setPrinters: (printers: string[]) => void;
	setUnitId: (unitId: string) => void;
}

/** Per-device auto-print settings plus the orders already printed, so reloads never reprint. */
export const useAutoPrintStore = create<AutoPrintState>()(
	persist(
		set => ({
			enabled: false,
			markPrinted: ids =>
				set(state => ({
					printedIds: [...new Set([...state.printedIds, ...ids])].slice(-MAX_PRINTED_IDS),
				})),
			printedIds: [],
			printers: [],
			setEnabled: enabled => set({ enabled }),
			setPrinters: printers => set({ printers }),
			setUnitId: unitId => set({ unitId }),
			unitId: "",
		}),
		{
			migrate: persisted => {
				const { printer, ...rest } = persisted as { printer?: string; printers?: string[] };
				return { ...rest, printers: rest.printers ?? (printer ? [printer] : []) } as AutoPrintState;
			},
			name: "auto-print",
			version: 1,
		},
	),
);
