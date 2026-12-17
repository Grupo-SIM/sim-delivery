import type { QueryClient } from "@tanstack/react-query";
import { getStaffCouriersQueryOptions } from "@/lib/api";

/** Whether the unit has any courier to assign; on failure, assume yes so the picker still shows. */
export async function unitHasCouriers(queryClient: QueryClient, unitId: string | undefined): Promise<boolean> {
	if (!unitId) return false;
	try {
		const couriers = await queryClient.fetchQuery({ ...getStaffCouriersQueryOptions({ unitId }), staleTime: 30_000 });
		return couriers.length > 0;
	} catch {
		return true;
	}
}
