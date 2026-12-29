import { useEffect, useMemo } from "react";
import { useGetUnits } from "@/lib/api";
import { canAccessAllUnits } from "@/lib/staff-guard";
import { ALL_UNITS, useAdminSelectedUnitStore } from "@/stores/admin-selected-unit";
import { useAuthStore } from "@/stores/auth";

/**
 * Unit filter shared by every admin screen (picked in the sidebar, kept per tab).
 * `unitId` is the effective unit: "" means every unit, which only owners/superAdmins may use.
 * `isReady` is false while units or the role load, or until a restricted role has a concrete unit.
 */
export function useAdminUnitScope() {
	const role = useAuthStore(state => state.role);
	const storedUnitId = useAdminSelectedUnitStore(state => state.unitId);
	const setUnitId = useAdminSelectedUnitStore(state => state.setUnitId);
	const { data, isPending: unitsPending } = useGetUnits();
	// The session may be read after the units: choosing before knowing the role would pin an owner to the first unit.
	const isPending = unitsPending || role === null;
	const canViewAll = canAccessAllUnits(role);

	const units = useMemo(
		() => [...(data ?? [])].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
		[data],
	);
	const unitId = useMemo(() => {
		// Screens that do not wait for `isReady` would ask for the first unit and then for the right one.
		if (isPending) return storedUnitId;
		if (units.some(unit => unit.id === storedUnitId)) return storedUnitId;
		return canViewAll ? ALL_UNITS : (units[0]?.id ?? ALL_UNITS);
	}, [canViewAll, isPending, storedUnitId, units]);

	useEffect(() => {
		if (isPending || unitId === storedUnitId) return;
		setUnitId(unitId);
	}, [isPending, setUnitId, storedUnitId, unitId]);

	return {
		canViewAll,
		isPending,
		isReady: !isPending && (canViewAll || unitId !== ALL_UNITS),
		setUnitId,
		unitId,
		units,
	};
}
