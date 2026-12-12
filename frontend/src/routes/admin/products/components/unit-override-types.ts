import type { GetUnitsByUnitIdProducts200 } from "@/lib/api";

type UnitProduct = GetUnitsByUnitIdProducts200[number];

export type UnitOptionOverride = UnitProduct["optionOverrides"][number];
export type UnitAdditionalOption = UnitProduct["additionalOptions"][number];

/** Additional option being edited; `id` is absent until the unit product is saved. */
export interface AdditionalOptionDraft {
	available: boolean;
	groupId: string;
	key: string;
	name: string;
	priceDeltaCents: number;
}
