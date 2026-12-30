import { DomainError } from "@/shared/errors";
import { encryptSimpaySecret } from "@/shared/infra/simpay-secrets";
import type { PrismaInstance } from "@/shared/infra/sql";
import { isValidMerchantDocument } from "@/shared/merchant-document";
import { slugify } from "@/shared/slug";
import { isValidTimeZone } from "@/shared/timeZone";
import type { CreateUnitBody, UnitReturn } from "../dtos";
import { UnitErrors } from "../errors";

export class CreateUnit {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(companyId: string | null, data: CreateUnitBody): Promise<UnitReturn> {
		if (!companyId) {
			throw new DomainError(UnitErrors.NO_COMPANY);
		}

		const cnpj = data.cnpj || null;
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

		let created: Awaited<ReturnType<typeof this.prisma.unit.create>>;
		try {
			created = await this.prisma.unit.create({
				data: {
					...data,
					cnpj,
					companyId,
					...(metaPixelId !== undefined && { metaPixelId }),
					...(metaCapiToken !== undefined && { metaCapiToken }),
					slug: slugify(data.name, "unidade"),
				},
			});
		} catch (error) {
			if ((error as { code?: string }).code === "P2002") throw new DomainError(UnitErrors.UNIT_NAME_TAKEN);
			throw error;
		}
		const { metaCapiToken: storedToken, ...unit } = created;
		return { ...unit, hasMetaCapiToken: Boolean(storedToken) };
	}
}
