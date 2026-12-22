import { create } from "zustand";
import { persist } from "zustand/middleware";

const MAX_PRINTED_IDS = 500;

interface AutoPrintState {
	/** Manually added or scanned network printers (`net:host:port` ids), kept per device. */
	networkPrinters: string[];
	printedIds: string[];
	/** Printers that each receive every new order's receipts; auto-print is on while at least one is selected. */
	printers: string[];
	/** Unit whose orders this station prints; empty only until the first unit is picked. */
	unitId: string;
	markPrinted: (ids: string[]) => void;
	addNetworkPrinters: (ids: string[]) => void;
	removeNetworkPrinter: (id: string) => void;
	setPrinters: (printers: string[]) => void;
	setUnitId: (unitId: string) => void;
}

/** Per-device auto-print settings plus the orders already printed, so reloads never reprint. */
export const useAutoPrintStore = create<AutoPrintState>()(
	persist(
		set => ({
			addNetworkPrinters: ids => set(state => ({ networkPrinters: [...new Set([...state.networkPrinters, ...ids])] })),
			markPrinted: ids =>
				set(state => ({
					printedIds: [...new Set([...state.printedIds, ...ids])].slice(-MAX_PRINTED_IDS),
				})),
			networkPrinters: [],
			printedIds: [],
			printers: [],
			removeNetworkPrinter: id =>
				set(state => ({
					networkPrinters: state.networkPrinters.filter(item => item !== id),
					printers: state.printers.filter(item => item !== id),
				})),
			setPrinters: printers => set({ printers }),
			setUnitId: unitId => set({ unitId }),
			unitId: "",
		}),
		{
			migrate: persisted => {
				const { enabled, printer, ...rest } = persisted as { enabled?: boolean; printer?: string; networkPrinters?: string[]; printers?: string[] };
				// Auto-print used to be a separate toggle: stations that left it off keep it off (no printers).
				const printers = enabled === false ? [] : (rest.printers ?? (printer ? [printer] : []));
				return { ...rest, networkPrinters: rest.networkPrinters ?? [], printers } as AutoPrintState;
			},
			name: "auto-print",
			version: 3,
		},
	),
);
