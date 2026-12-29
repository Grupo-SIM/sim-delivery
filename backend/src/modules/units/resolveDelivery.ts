import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import { haversineKm } from "@/shared/utils/geo";
import type { FreightSimulateReturn } from "./dtos";
import { UnitErrors } from "./errors";
import {
	type DeliveryEta,
	type NeighborhoodDeliveryUnit,
	resolveNeighborhoodDelivery,
	withDefaultEta,
} from "./resolveNeighborhoodDelivery";

export interface DeliveryUnit extends NeighborhoodDeliveryUnit {
	deliveryFee: number;
	deliveryFeeFallbackEnabled: boolean;
	deliveryZones: (DeliveryEta & { fee: number; radiusKm: number })[];
	latitude: number | null;
	longitude: number | null;
	neighborhoodDeliveryEnabled: boolean;
}

export interface DeliveryAddress {
	latitude?: number | null;
	longitude?: number | null;
	neighborhood?: string | null;
	zipCode?: string | null;
}

/**
 * Fee and time the unit charges to deliver at an address: the only source for both the simulation and the order, so
 * the customer pays what was shown. A unit prices either by neighborhood or by distance, where the nearest zone that
 * covers the address wins. Whatever neither covers pays the flat fee, or throws OUT_OF_DELIVERY_RANGE when the unit
 * disabled it; an excluded neighborhood is always refused.
 */
export async function resolveDelivery(
	prisma: PrismaInstance,
	unit: DeliveryUnit,
	address: DeliveryAddress,
): Promise<FreightSimulateReturn> {
	let distanceKm: number | undefined;
	if (unit.neighborhoodDeliveryEnabled) {
		const resolution = await resolveNeighborhoodDelivery(prisma, unit, address);
		if (resolution.status === "excluded") throw new DomainError(UnitErrors.OUT_OF_DELIVERY_RANGE);
		if (resolution.status === "served") {
			const { delivery } = resolution;
			return { deliveryFee: delivery.fee, neighborhood: delivery.name, ...etaFields(delivery) };
		}
	} else {
		distanceKm = distanceBetween(unit, address);
		const zone = nearestZone(unit.deliveryZones, distanceKm);
		if (zone) return { deliveryFee: zone.fee, distanceKm, ...etaFields(withDefaultEta(zone, unit)) };
	}

	if (!unit.deliveryFeeFallbackEnabled) throw new DomainError(UnitErrors.OUT_OF_DELIVERY_RANGE);
	const eta = withDefaultEta({ etaMaxMinutes: null, etaMinMinutes: null }, unit);
	return { deliveryFee: unit.deliveryFee, distanceKm, ...etaFields(eta) };
}

/** Undefined while either side has no coordinates. */
function distanceBetween(unit: DeliveryUnit, { latitude, longitude }: DeliveryAddress): number | undefined {
	if (latitude == null || longitude == null || unit.latitude == null || unit.longitude == null) return;
	return haversineKm({ latitude: unit.latitude, longitude: unit.longitude }, { latitude, longitude });
}

function nearestZone(zones: DeliveryUnit["deliveryZones"], distanceKm: number | undefined) {
	if (distanceKm === undefined) return;
	return zones.filter(zone => distanceKm <= zone.radiusKm).sort((a, b) => a.radiusKm - b.radiusKm)[0];
}

const etaFields = ({ etaMaxMinutes, etaMinMinutes }: DeliveryEta) => ({
	etaMaxMinutes: etaMaxMinutes ?? undefined,
	etaMinMinutes: etaMinMinutes ?? undefined,
});
