import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import { completeUnitWhere } from "@/shared/resolve-cnpj";
import type { FreightSimulateBody, FreightSimulateReturn } from "../dtos";
import { UnitErrors } from "../errors";
import { resolveDelivery } from "../resolveDelivery";

export class SimulateFreight {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute({ unitId, slug, ...address }: FreightSimulateBody): Promise<FreightSimulateReturn> {
		const company = await this.prisma.company.findUnique({ where: { slug } });
		if (!company) throw new DomainError(UnitErrors.NO_COMPANY);

		const unit = await this.prisma.unit.findFirst({
			include: { deliveryZones: true },
			where: { active: true, companyId: company.id, id: unitId, ...completeUnitWhere(company) },
		});
		if (!unit) throw new DomainError(UnitErrors.UNIT_NOT_FOUND);

		return resolveDelivery(this.prisma, unit, address);
	}
}
