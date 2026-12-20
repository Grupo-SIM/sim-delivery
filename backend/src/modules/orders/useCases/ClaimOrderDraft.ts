import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { ClaimOrderDraftReturn } from "../dtos";
import { OrderErrors } from "../errors";

/**
 * Associates a draft to the account that verified the sign-up link and hands its cart back so checkout
 * resumes where the buyer left. Claiming again with the same user is allowed (link opened twice).
 */
export class ClaimOrderDraft {
	constructor(private readonly prisma: PrismaInstance) {}

	async execute(userId: string, draftId: string, now = new Date()): Promise<ClaimOrderDraftReturn> {
		const { count } = await this.prisma.orderDraft.updateMany({
			data: { claimedAt: now, userId },
			where: { expiresAt: { gt: now }, id: draftId, OR: [{ userId: null }, { userId }] },
		});
		if (count === 0) throw new DomainError(OrderErrors.DRAFT_NOT_FOUND);

		const draft = await this.prisma.orderDraft.findUniqueOrThrow({ select: { payload: true }, where: { id: draftId } });
		return draft.payload as ClaimOrderDraftReturn;
	}
}
