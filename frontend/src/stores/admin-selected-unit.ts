import { create } from "zustand";

const TAB_KEY = "admin-selected-unit";
const LATEST_KEY = "admin-selected-unit-latest";

/** Empty string means every unit ("Todos"). */
export const ALL_UNITS = "";

interface AdminSelectedUnitState {
	/** Unit filter for every admin screen; `ALL_UNITS` ("") means all units. */
	unitId: string;
	setUnitId: (unitId: string) => void;
	clear: () => void;
}

function read(storage: () => Storage, key: string): string | null {
	try {
		return storage().getItem(key);
	} catch {
		return null;
	}
}

function write(storage: () => Storage, key: string, value: string) {
	try {
		storage().setItem(key, value);
	} catch {
		// Storage blocked: selection simply stays in memory for this tab.
	}
}

/**
 * Each tab owns its selection (`sessionStorage`), so choosing a unit in one tab never
 * changes another. `localStorage` only records the latest choice to seed brand-new tabs.
 */
function initialUnitId(): string {
	return read(() => sessionStorage, TAB_KEY) ?? read(() => localStorage, LATEST_KEY) ?? ALL_UNITS;
}

export const useAdminSelectedUnitStore = create<AdminSelectedUnitState>()(set => ({
	clear: () => {
		write(() => sessionStorage, TAB_KEY, ALL_UNITS);
		set({ unitId: ALL_UNITS });
	},
	setUnitId: unitId => {
		write(() => sessionStorage, TAB_KEY, unitId);
		write(() => localStorage, LATEST_KEY, unitId);
		set({ unitId });
	},
	unitId: initialUnitId(),
}));
