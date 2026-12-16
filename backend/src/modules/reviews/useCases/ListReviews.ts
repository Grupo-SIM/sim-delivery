import type { PrismaInstance } from "@/shared/infra/sql";
import type { ListReviewsQuery, ReviewListReturn } from "../dtos";

export class ListReviews {
	constructor(private readonly prisma: PrismaInstance) {}

	/** `unitIds` restricts the listing to orders from those units (admin unit scope). */
	async execute(companyId: string | null, query: ListReviewsQuery, unitIds?: string[]): Promise<ReviewListReturn> {
		const { unitId } = query;
		const orderUnitFilter = unitIds ? { unitId: { in: unitIds } } : unitId ? { unitId } : undefined;

		const reviews = await this.prisma.review.findMany({
			include: { customer: { include: { user: true } } },
			orderBy: { createdAt: "desc" },
			where: {
				...(companyId ? { companyId } : {}),
				...(orderUnitFilter ? { order: orderUnitFilter } : {}),
			},
		});

		return reviews.map(r => ({
			comment: r.comment,
			companyId: r.companyId,
			createdAt: r.createdAt,
			customerId: r.customerId,
			customerName: r.customer.user.name ?? "",
			id: r.id,
			orderId: r.orderId,
			rating: r.rating,
			updatedAt: r.updatedAt,
		}));
	}
}
