import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import { completeUnitWhere } from "@/shared/resolve-cnpj";
import { haversineKm } from "@/shared/utils/geo";
import type { FreightSimulateBody, FreightSimulateReturn } from "../dtos";
import { UnitErrors } from "../errors";
import { resolveNeighborhoodDelivery, withDefaultEta } from "../resolveNeighborhoodDelivery";

export class SimulateFreight {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute({
		unitId,
		slug,
		latitude,
		longitude,
		neighborhood,
		zipCode,
	}: FreightSimulateBody): Promise<FreightSimulateReturn> {
		const company = await this.prisma.company.findUnique({ where: { slug } });
		if (!company) throw new DomainError(UnitErrors.NO_COMPANY);

		const unit = await this.prisma.unit.findFirst({
			select: {
				deliveryEtaMaxMinutes: true,
				deliveryEtaMinMinutes: true,
				deliveryFee: true,
				deliveryFeeFallbackEnabled: true,
				deliveryZones: { orderBy: { radiusKm: "asc" } },
				id: true,
				latitude: true,
				longitude: true,
				neighborhoodDeliveryEnabled: true,
			},
			where: { active: true, companyId: company.id, id: unitId, ...completeUnitWhere(company) },
		});
		if (!unit) throw new DomainError(UnitErrors.UNIT_NOT_FOUND);

		if (unit.neighborhoodDeliveryEnabled) {
			const resolution = await resolveNeighborhoodDelivery(this.prisma, unit, { neighborhood, zipCode });
			if (resolution.status === "excluded") {
				throw new DomainError(UnitErrors.OUT_OF_DELIVERY_RANGE);
			}
			if (resolution.status === "served") {
				const { delivery } = resolution;
				return {
					deliveryFee: delivery.fee,
					etaMaxMinutes: delivery.etaMaxMinutes ?? undefined,
					etaMinMinutes: delivery.etaMinMinutes ?? undefined,
					neighborhood: delivery.name,
				};
			}
			if (!unit.deliveryFeeFallbackEnabled) {
				throw new DomainError(UnitErrors.OUT_OF_DELIVERY_RANGE);
			}
			return { deliveryFee: unit.deliveryFee, ...defaultEta(unit) };
		}

		const distanceKm =
			latitude !== undefined && longitude !== undefined && unit.latitude !== null && unit.longitude !== null
				? haversineKm({ latitude: unit.latitude, longitude: unit.longitude }, { latitude, longitude })
				: null;

		const zone = distanceKm !== null ? unit.deliveryZones.find(z => distanceKm <= z.radiusKm) : undefined;

		if (zone) {
			const eta = withDefaultEta(zone, unit);
			return {
				deliveryFee: zone.fee,
				distanceKm: distanceKm ?? undefined,
				etaMaxMinutes: eta.etaMaxMinutes ?? undefined,
				etaMinMinutes: eta.etaMinMinutes ?? undefined,
			};
		}

		if (!unit.deliveryFeeFallbackEnabled) {
			throw new DomainError(UnitErrors.OUT_OF_DELIVERY_RANGE);
		}

		return { deliveryFee: unit.deliveryFee, distanceKm: distanceKm ?? undefined, ...defaultEta(unit) };
	}
}

/** The unit's default delivery time as optional freight fields. */
function defaultEta(unit: { deliveryEtaMaxMinutes: number | null; deliveryEtaMinMinutes: number | null }) {
	return {
		etaMaxMinutes: unit.deliveryEtaMaxMinutes ?? undefined,
		etaMinMinutes: unit.deliveryEtaMinMinutes ?? undefined,
	};
}
