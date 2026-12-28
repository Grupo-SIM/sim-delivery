import type { PrismaInstance } from "@/shared/infra/sql";
import type { Role } from "@/shared/permissions";
import { isUnitCnpjMissing } from "@/shared/resolve-cnpj";
import type { UnitWithStatusListReturn } from "../dtos";
import { isUnitOpen } from "../isUnitOpen";

export class ListUnits {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(companyId: string | null, role?: Role, userId?: string): Promise<UnitWithStatusListReturn> {
		const staffUnitScope =
			role !== undefined && !["owner", "superAdmin"].includes(role) && userId
				? { staffUnits: { some: { userId } } }
				: {};
		const company = companyId
			? await this.prisma.company.findUnique({ select: { cnpjSource: true }, where: { id: companyId } })
			: null;
		const units = await this.prisma.unit.findMany({
			include: { hours: true },
			orderBy: [{ active: "asc" }, { createdAt: "asc" }],
			where: { ...(companyId ? { companyId } : {}), ...staffUnitScope },
		});

		return units.map(({ hours, metaCapiToken, ...unit }) => ({
			...unit,
			hasMetaCapiToken: Boolean(metaCapiToken),
			incomplete: company ? isUnitCnpjMissing(company, unit.cnpj) : false,
			isOpenNow: isUnitOpen(hours, unit.isOpenManual, new Date(), unit.timeZone),
		}));
	}
}
