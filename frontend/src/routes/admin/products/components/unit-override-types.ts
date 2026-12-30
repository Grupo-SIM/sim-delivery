import type { GetUnitsByUnitIdProducts200 } from "@/lib/api";

type UnitProduct = GetUnitsByUnitIdProducts200[number];

export type UnitOptionOverride = UnitProduct["optionOverrides"][number];
export type UnitAdditionalOption = UnitProduct["additionalOptions"][number];

/** Additional option being edited; `id` is absent until the unit product is saved. */
export interface AdditionalOptionDraft {
	available: boolean;
	description: string;
	groupId: string;
	/** Present once the unit product exists; omitted for a new option. */
	id?: string;
	imageUrl: string | null;
	key: string;
	maxPerItem: number | null;
	name: string;
	priceDeltaCents: number;
	sortOrder: number;
}
