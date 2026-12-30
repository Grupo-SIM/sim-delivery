import { DomainError } from "@/shared/errors";
import { encryptSimpaySecret } from "@/shared/infra/simpay-secrets";
import type { PrismaInstance } from "@/shared/infra/sql";
import { isValidMerchantDocument } from "@/shared/merchant-document";
import { slugify } from "@/shared/slug";
import { isValidTimeZone } from "@/shared/timeZone";
import type { UnitReturn, UpdateUnitBody } from "../dtos";
import { UnitErrors } from "../errors";

export class UpdateUnit {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(companyId: string | null, unitId: string, data: UpdateUnitBody): Promise<UnitReturn> {
		const unit = await this.prisma.unit.findFirst({
			where: { ...(companyId ? { companyId } : {}), id: unitId },
		});
		if (!unit) {
			throw new DomainError(UnitErrors.UNIT_NOT_FOUND);
		}

		const cnpj = data.cnpj === undefined ? undefined : data.cnpj || null;
		if (cnpj && !isValidMerchantDocument(cnpj)) throw new DomainError(UnitErrors.INVALID_CNPJ);

		if (data.timeZone !== undefined && !isValidTimeZone(data.timeZone))
			throw new DomainError(UnitErrors.INVALID_TIME_ZONE);

		const metaPixelId = data.metaPixelId === undefined ? undefined : data.metaPixelId?.trim() || null;
		const metaCapiToken =
			data.metaCapiToken === undefined
				? undefined
				: data.metaCapiToken?.trim()
					? encryptSimpaySecret(data.metaCapiToken.trim())
					: null;

		let updatedUnit: Awaited<ReturnType<typeof this.prisma.unit.update>>;
		try {
			updatedUnit = await this.prisma.unit.update({
				data: {
					...data,
					...(cnpj !== undefined && { cnpj }),
					...(metaPixelId !== undefined && { metaPixelId }),
					...(metaCapiToken !== undefined && { metaCapiToken }),
					...(data.name && { slug: slugify(data.name, "unidade") }),
				},
				where: { id: unitId },
			});
		} catch (error) {
			if ((error as { code?: string }).code === "P2002") throw new DomainError(UnitErrors.UNIT_NAME_TAKEN);
			throw error;
		}
		const { metaCapiToken: storedToken, ...updated } = updatedUnit;
		return { ...updated, hasMetaCapiToken: Boolean(storedToken) };
	}
}
