import { defaultReceiptTemplate } from "@/modules/receiptTemplates/defaultReceiptTemplate";
import { isValidReceiptTemplate } from "@/modules/receiptTemplates/validateReceiptTemplate";
import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { OrderReceiptReturn } from "../dtos";
import { OrderErrors } from "../errors";

export class GetOrderReceipt {
	constructor(private readonly prisma: PrismaInstance) {}

	/** `unitIds` leaves only the orders of those units within reach. */
	async execute(companyId: string | null, orderId: string, unitIds?: string[]): Promise<OrderReceiptReturn> {
		const order = await this.prisma.order.findFirst({
			include: {
				address: true,
				company: { select: { name: true, receiptTemplate: true } },
				customer: { include: { user: { select: { name: true, phoneNumber: true } } } },
				feeSnapshots: { include: { itemFees: true } },
				items: { include: { feeSnapshots: true, optionSnapshots: true } },
				payment: { select: { amount: true, method: true, refundedAmount: true, status: true } },
				preparedBy: { select: { id: true, name: true } },
				unit: { select: { id: true, name: true } },
			},
			where: {
				...(companyId ? { companyId } : {}),
				...(unitIds ? { unitId: { in: unitIds } } : {}),
				id: orderId,
			},
		});

		if (!order) throw new DomainError(OrderErrors.ORDER_NOT_FOUND);
		const previousOrders = await this.prisma.order.count({
			where: {
				companyId: order.companyId,
				customerId: order.customerId,
				displayNumber: { lt: order.displayNumber },
				status: { notIn: ["cancelado", "falta_de_pagamento"] },
			},
		});

		// Embedded fees are invisible to the admin: everything is shown as if they never existed.
		const embeddedTotal = order.feeSnapshots
			.filter(fee => fee.displayMode === "embedded")
			.reduce((sum, fee) => sum + fee.amountCents, 0);

		return {
			address: order.address
				? {
						addressLine: order.address.addressLine,
						city: order.address.city,
						complement: order.address.complement,
						neighborhood: order.address.neighborhood,
						number: order.address.number,
						reference: order.address.reference,
						state: order.address.state,
						zipCode: order.address.zipCode,
					}
				: null,
			buyerFeeTotalCents: order.buyerFeeTotalCents - embeddedTotal,
			cashbackCentsRedeemed: order.cashbackCentsRedeemed,
			companyName: order.company.name,
			createdAt: order.createdAt,
			customer: {
				cpf: order.customer.cpf,
				name: order.customer.user.name ?? "",
				phone: order.customer.phone ?? order.customer.user.phoneNumber ?? null,
			},
			deliveryCode: order.deliveryCode,
			deliveryFee: order.deliveryFee,
			deliveryMethod: order.deliveryMethod,
			discountCents: order.discountCents,
			displayNumber: order.displayNumber,
			estimatedDeliveryAt: order.estimatedStatusCompletionAt,
			fees: order.feeSnapshots
				.filter(fee => fee.displayMode !== "embedded")
				.map(fee => ({
					amountCents: fee.amountCents,
					displayMode: fee.displayMode,
					id: fee.id,
					name: fee.name,
				})),
			id: order.id,
			isFirstOrder: previousOrders === 0,
			items: order.items.map(item => ({
				displayTotal: item.total,
				displayUnitPrice: item.unitPrice,
				id: item.id,
				note: item.note,
				options: item.optionSnapshots.map(option => ({
					groupName: option.groupName,
					optionName: option.optionName,
					priceDeltaCents: option.priceDeltaCents,
					quantity: option.quantity,
				})),
				productName: item.productName,
				quantity: item.quantity,
				total: item.total,
				unitPrice: item.unitPrice,
			})),
			loyaltyPointsRedeemed: order.loyaltyPointsRedeemed,
			payment: order.payment
				? { ...order.payment, amount: Math.max(0, order.payment.amount - embeddedTotal) }
				: null,
			preparedBy: order.preparedBy && { ...order.preparedBy, name: order.preparedBy.name ?? "" },
			status: order.status,
			subtotal: order.subtotal,
			template: isValidReceiptTemplate(order.company.receiptTemplate)
				? order.company.receiptTemplate
				: defaultReceiptTemplate,
			total: order.total - embeddedTotal,
			unit: order.unit,
		};
	}
}
