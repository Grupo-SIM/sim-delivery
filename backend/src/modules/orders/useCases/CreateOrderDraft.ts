import { completeUnitWhere } from "@/shared/resolve-cnpj";
import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { CreateOrderDraftBody, OrderDraftReturn } from "../dtos";
import { OrderErrors } from "../errors";

export const ORDER_DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1_000;

/** Stores an anonymous buyer's cart as a draft (not an order) so it survives sign-up in another browser. */
export class CreateOrderDraft {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(data: CreateOrderDraftBody, now = new Date()): Promise<OrderDraftReturn> {
		const company = await this.prisma.company.findUnique({ where: { slug: data.slug } });
		if (!company) throw new DomainError(OrderErrors.COMPANY_NOT_FOUND);

		const unit = await this.prisma.unit.findFirst({
			select: { id: true },
			where: { active: true, companyId: company.id, slug: data.unitSlug, ...completeUnitWhere(company) },
		});
		if (!unit) throw new DomainError(OrderErrors.UNIT_NOT_FOUND);

		await this.prisma.orderDraft.deleteMany({ where: { expiresAt: { lt: now } } });
		const draft = await this.prisma.orderDraft.create({
			data: { companyId: company.id, expiresAt: new Date(now.getTime() + ORDER_DRAFT_TTL_MS), payload: data },
			select: { id: true },
		});
		return { id: draft.id };
	}
}
