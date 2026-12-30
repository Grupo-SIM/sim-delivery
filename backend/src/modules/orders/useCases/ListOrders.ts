import { merchantAmount } from "@/modules/reports/utils/merchantAmount";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { Role } from "@/shared/permissions";
import { customerOrderFilter } from "../customer-order-filter";
import type { AdminOrderListReturn, ListOrdersQuery } from "../dtos";
import { readOrigin } from "../origin";
import { getBusinessShiftDateRanges } from "./getBusinessShiftDateRanges";
import { getCurrentBusinessShiftStart } from "./getCurrentBusinessShiftStart";

export class ListOrders {
	constructor(private readonly prisma: PrismaInstance) {}
	async execute(
		companyId: string | null,
		query: ListOrdersQuery,
		role?: Role,
		userId?: string,
	): Promise<AdminOrderListReturn> {
		const {
			customerId,
			deliveryMethod,
			from,
			hasCoupon,
			search,
			status,
			to,
			unitId,
			utmCampaign,
			utmContent,
			utmMedium,
			utmSource,
		} = query;
		// The operational board includes the current shift and unresolved orders from earlier shifts. A customer history,
		// however, must cover every eligible order so it agrees with the customer metrics.
		const usesCurrentShift = !customerId && !from && !to;
		const usesSelectedShifts =
			!customerId &&
			Boolean(from || to) &&
			[from, to].every(value => !value || /^\d{4}-\d{2}-\d{2}$/.test(value));
		const staffUnitScope =
			role !== undefined && !["owner", "superAdmin"].includes(role) && userId
				? { staffUnits: { some: { userId } } }
				: {};
		const shiftStarts =
			usesCurrentShift || usesSelectedShifts
				? await this.prisma.unit.findMany({
						select: { hours: true, id: true, timeZone: true },
						where: {
							...(companyId ? { companyId } : {}),
							...staffUnitScope,
							...(unitId ? { id: unitId } : {}),
						},
					})
				: [];
		const currentShiftFilter = usesCurrentShift
			? {
					OR: shiftStarts.map(unit => ({
						OR: [
							{ createdAt: { gte: getCurrentBusinessShiftStart(unit.hours, new Date(), unit.timeZone) } },
							{ status: { in: ["recebido", "em_preparo", "pronto", "saiu_para_entrega", "problema"] } },
						],
						unitId: unit.id,
					})),
				}
			: null;
		const selectedShiftFilter = usesSelectedShifts
			? {
					OR: shiftStarts.map(unit => ({
						OR: getBusinessShiftDateRanges(unit.hours, from, to, unit.timeZone).map(createdAt => ({
							createdAt,
						})),
						unitId: unit.id,
					})),
				}
			: null;
		const periodFilter = currentShiftFilter ?? selectedShiftFilter;
		const searchFilter = search
			? {
					OR: [
						{ id: { contains: search } },
						{ customer: { user: { name: { contains: search, mode: "insensitive" as const } } } },
						{ customer: { phone: { contains: search } } },
					],
				}
			: null;
		const orders = await this.prisma.order.findMany({
			include: {
				address: {
					select: {
						addressLine: true,
						city: true,
						complement: true,
						neighborhood: true,
						number: true,
						reference: true,
						state: true,
						zipCode: true,
					},
				},
				coupon: { select: { code: true, type: true, value: true } },
				customer: { include: { user: true } },
				delivery: { select: { courier: { select: { name: true } }, courierId: true, id: true } },
				feeSnapshots: true,
				items: { include: { feeSnapshots: true, optionSnapshots: true } },
				payment: {
					select: { coproductionCents: true, netAmountCents: true, sellerFeeCents: true, status: true },
				},
				preparedBy: { select: { id: true, name: true } },
				refunds: { orderBy: { createdAt: "desc" }, select: { status: true }, take: 1 },
				unit: true,
			},
			orderBy: { createdAt: "desc" },
			where: {
				...(companyId ? { companyId } : {}),
				...(role !== undefined && !["owner", "superAdmin"].includes(role) && userId
					? {
							...(role === "courier" ? { delivery: { courierId: userId }, deliveryMethod: "delivery" } : {}),
							unit: staffUnitScope,
						}
					: {}),
				...(customerId ? { customerId } : {}),
				...(customerId ? customerOrderFilter : {}),
				...(deliveryMethod ? { deliveryMethod } : {}),
				...(status ? { status } : {}),
				...(unitId ? { unitId } : {}),
				...(utmSource ? { firstUtmSource: utmSource.toLowerCase() } : {}),
				...(utmMedium ? { firstUtmMedium: utmMedium.toLowerCase() } : {}),
				...(utmCampaign ? { firstUtmCampaign: utmCampaign.toLowerCase() } : {}),
				...(utmContent ? { firstUtmContent: utmContent.toLowerCase() } : {}),
				...(hasCoupon !== undefined ? (hasCoupon ? { couponId: { not: null } } : { couponId: null }) : {}),
				...(!usesSelectedShifts && (from || to)
					? {
							createdAt: {
								...(from ? { gte: new Date(from) } : {}),
								...(to ? { lte: new Date(to) } : {}),
							},
						}
					: {}),
				...(periodFilter && searchFilter
					? { AND: [periodFilter, searchFilter] }
					: (periodFilter ?? searchFilter ?? {})),
			},
		});
		const unitProductIds = [
			...new Set(
				orders.flatMap(order =>
					order.items.map(item => item.unitProductId).filter((id): id is string => !!id),
				),
			),
		];
		const stockedUnitProducts = new Set(
			(
				await this.prisma.unitProduct.findMany({
					select: { id: true },
					where: { id: { in: unitProductIds }, stock: { not: null } },
				})
			).map(product => product.id),
		);
		const productIds = [...new Set(orders.flatMap(order => order.items.map(item => item.productId)))];
		const products = await this.prisma.product.findMany({
			select: { id: true, imageUrl: true },
			where: { id: { in: productIds } },
		});
		const imageUrlByProductId = new Map(products.map(product => [product.id, product.imageUrl || null]));
		return orders.map(o => {
			// Embedded fees are invisible to the admin: everything is shown as if they never existed.
			const embeddedIds = new Set(
				(o.feeSnapshots ?? []).filter(fee => fee.displayMode === "embedded").map(fee => fee.id),
			);
			const embeddedTotal = (o.feeSnapshots ?? [])
				.filter(fee => embeddedIds.has(fee.id))
				.reduce((sum, fee) => sum + fee.amountCents, 0);
			return {
				address: o.address,
				addressId: o.addressId,
				buyerFeeTotalCents: o.buyerFeeTotalCents - embeddedTotal,
				cancelReason: o.cancelReason,
				canRestoreStock: o.items.some(
					item => item.unitProductId !== null && stockedUnitProducts.has(item.unitProductId),
				),
				cashbackCentsRedeemed: o.cashbackCentsRedeemed,
				companyId: o.companyId,
				couponCode: o.coupon?.code ?? null,
				couponId: o.couponId,
				couponType: o.coupon?.type ?? null,
				couponValue: o.coupon?.value ?? null,
				createdAt: o.createdAt,
				customerId: o.customerId,
				customerName: o.customer.user.name ?? "",
				customerPhone: o.customer.phone ?? null,
				delivery: o.delivery
					? { courierId: o.delivery.courierId, courierName: o.delivery.courier.name ?? "", id: o.delivery.id }
					: null,
				deliveryCode: o.deliveryCode,
				deliveryFee: o.deliveryFee,
				deliveryMethod: o.deliveryMethod,
				discountCents: o.discountCents,
				displayNumber: o.displayNumber,
				estimatedStatusCompletionAt: o.estimatedStatusCompletionAt,
				fees: (o.feeSnapshots ?? []).filter(fee => !embeddedIds.has(fee.id)),
				id: o.id,
				items: o.items.map(item => ({
					...item,
					displayTotal: item.total,
					displayUnitPrice: item.unitPrice,
					feeSnapshots: (item.feeSnapshots ?? []).filter(
						itemFee => !embeddedIds.has(itemFee.orderFeeSnapshotId),
					),
					imageUrl: imageUrlByProductId.get(item.productId) ?? null,
					options: item.optionSnapshots,
				})),
				loyaltyPointsRedeemed: o.loyaltyPointsRedeemed,
				merchantAmountCents: merchantAmount(o),
				origin: readOrigin(o),
				payment: o.payment ? { status: o.payment.status } : null,
				preparedBy: o.preparedBy && { ...o.preparedBy, name: o.preparedBy.name ?? "" },
				problemReason: o.problemReason,
				refundedCents: o.refundedCents,
				refundPending: refundPending(o.status, o.refunds[0]?.status),
				status: o.status,
				subtotal: o.subtotal,
				total: o.total - embeddedTotal,
				unitId: o.unitId,
				unitName: o.unit.name,
				unitPrepTimeMaxMinutes: o.unit.prepTimeMaxMinutes,
				unitPrepTimeMinMinutes: o.unit.prepTimeMinMinutes,
				updatedAt: o.updatedAt,
			};
		});
	}
}

function refundPending(status: string, latestRefundStatus: string | undefined) {
	return status === "cancelado" && (latestRefundStatus === "failed" || latestRefundStatus === "pending");
}
