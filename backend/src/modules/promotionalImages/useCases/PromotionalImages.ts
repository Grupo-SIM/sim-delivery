import { assertCompanyUnits } from "@/modules/units/assertCompanyUnits";
import { UnitErrors } from "@/modules/units/errors";
import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import type {
	CreatePromotionalImageBody,
	PromotionalImageListReturn,
	PromotionalImageReturn,
	PromotionalImageUnitsReturn,
	UpdatePromotionalImageBody,
} from "../dtos";
import { PromotionalImageErrors } from "../errors";

export class ListPromotionalImages {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(companyId: string | null): Promise<PromotionalImageListReturn> {
		if (!companyId) throw new DomainError(PromotionalImageErrors.NO_COMPANY);
		return this.prisma.promotionalImage.findMany({ orderBy: { createdAt: "asc" }, where: { companyId } });
	}
}

export class CreatePromotionalImage {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(companyId: string | null, data: CreatePromotionalImageBody): Promise<PromotionalImageReturn> {
		if (!companyId) throw new DomainError(PromotionalImageErrors.NO_COMPANY);
		return this.prisma.promotionalImage.create({ data: { ...data, companyId } });
	}
}

export class UpdatePromotionalImage {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(
		companyId: string | null,
		promotionalImageId: string,
		data: UpdatePromotionalImageBody,
	): Promise<PromotionalImageReturn> {
		const image = companyId
			? await this.prisma.promotionalImage.findFirst({ where: { companyId, id: promotionalImageId } })
			: null;
		if (!image) throw new DomainError(PromotionalImageErrors.PROMOTIONAL_IMAGE_NOT_FOUND);
		return this.prisma.promotionalImage.update({ data, where: { id: promotionalImageId } });
	}
}

export class DeletePromotionalImage {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(companyId: string | null, promotionalImageId: string): Promise<void> {
		const image = companyId
			? await this.prisma.promotionalImage.findFirst({ where: { companyId, id: promotionalImageId } })
			: null;
		if (!image) throw new DomainError(PromotionalImageErrors.PROMOTIONAL_IMAGE_NOT_FOUND);
		await this.prisma.promotionalImage.delete({ where: { id: promotionalImageId } });
	}
}

export class ListPromotionalImageUnits {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(
		companyId: string | null,
		promotionalImageId: string,
		permittedUnitIds?: string[],
	): Promise<PromotionalImageUnitsReturn> {
		const image = companyId
			? await this.prisma.promotionalImage.findFirst({ where: { companyId, id: promotionalImageId } })
			: null;
		if (!image) throw new DomainError(PromotionalImageErrors.PROMOTIONAL_IMAGE_NOT_FOUND);
		const rows = await this.prisma.unitPromotionalImage.findMany({
			select: { unitId: true },
			where: { promotionalImageId, ...(permittedUnitIds ? { unitId: { in: permittedUnitIds } } : {}) },
		});
		return rows.map(row => row.unitId);
	}
}

export class SetPromotionalImageUnits {
	constructor(private readonly prisma: PrismaInstance) {}

	/** Replaces the units that show the image. Somebody restricted to units leaves the other ones as they are. */
	async execute(
		companyId: string | null,
		promotionalImageId: string,
		unitIds: string[],
		permittedUnitIds?: string[],
	): Promise<PromotionalImageUnitsReturn> {
		if (!companyId) throw new DomainError(PromotionalImageErrors.NO_COMPANY);
		const image = await this.prisma.promotionalImage.findFirst({
			where: { companyId, id: promotionalImageId },
		});
		if (!image) throw new DomainError(PromotionalImageErrors.PROMOTIONAL_IMAGE_NOT_FOUND);
		const uniqueIds = [...new Set(unitIds)];
		await assertCompanyUnits(this.prisma, companyId, uniqueIds);
		const existing = await this.prisma.unitPromotionalImage.findMany({
			select: { position: true, unitId: true },
			where: {
				promotionalImageId,
				...(permittedUnitIds ? { unitId: { in: permittedUnitIds } } : {}),
			},
		});
		const existingPositions = new Map(existing.map(row => [row.unitId, row.position]));
		const removedUnitIds = existing.map(row => row.unitId).filter(unitId => !uniqueIds.includes(unitId));
		const newUnitIds = uniqueIds.filter(unitId => !existingPositions.has(unitId));
		const maxima = newUnitIds.length
			? await this.prisma.unitPromotionalImage.groupBy({
					_max: { position: true },
					by: ["unitId"],
					where: { unitId: { in: newUnitIds } },
				})
			: [];
		const nextPositions = new Map(maxima.map(row => [row.unitId, (row._max.position ?? -1) + 1] as const));
		const operations = [
			...(removedUnitIds.length
				? [
						this.prisma.unitPromotionalImage.deleteMany({
							where: { promotionalImageId, unitId: { in: removedUnitIds } },
						}),
					]
				: []),
			...(newUnitIds.length
				? [
						this.prisma.unitPromotionalImage.createMany({
							data: newUnitIds.map(unitId => {
								const position = nextPositions.get(unitId) ?? 0;
								nextPositions.set(unitId, position + 1);
								return { position, promotionalImageId, unitId };
							}),
						}),
					]
				: []),
		];
		if (operations.length) await this.prisma.$transaction(operations);
		return uniqueIds;
	}
}

export class ListUnitPromotionalImages {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(companyId: string | null, unitId: string): Promise<PromotionalImageListReturn> {
		const unit = companyId ? await this.prisma.unit.findFirst({ where: { companyId, id: unitId } }) : null;
		if (!unit) throw new DomainError(UnitErrors.UNIT_NOT_FOUND);
		const rows = await this.prisma.unitPromotionalImage.findMany({
			include: { promotionalImage: true },
			orderBy: [{ position: "asc" }, { createdAt: "asc" }],
			where: { unitId },
		});
		return rows.map(row => row.promotionalImage);
	}
}

export class SetUnitPromotionalImages {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(
		companyId: string | null,
		unitId: string,
		promotionalImageIds: string[],
	): Promise<PromotionalImageListReturn> {
		if (!companyId) throw new DomainError(PromotionalImageErrors.NO_COMPANY);
		await assertCompanyUnits(this.prisma, companyId, [unitId]);
		const uniqueIds = [...new Set(promotionalImageIds)];
		if (uniqueIds.length > 0) {
			const count = await this.prisma.promotionalImage.count({
				where: { companyId, id: { in: uniqueIds } },
			});
			if (count !== uniqueIds.length) {
				throw new DomainError(PromotionalImageErrors.PROMOTIONAL_IMAGE_NOT_FOUND);
			}
		}
		await this.prisma.$transaction([
			this.prisma.unitPromotionalImage.deleteMany({ where: { unitId } }),
			this.prisma.unitPromotionalImage.createMany({
				data: uniqueIds.map((promotionalImageId, position) => ({ position, promotionalImageId, unitId })),
			}),
		]);
		return new ListUnitPromotionalImages(this.prisma).execute(companyId, unitId);
	}
}
