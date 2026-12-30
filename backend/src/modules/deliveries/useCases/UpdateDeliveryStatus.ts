import type { OrderStatusEmailTemplate, OrderStatusWhatsAppTemplate } from "@/modules/branding/dtos";
import {
	dispatchOrderStatusWhatsApp,
	getOrderReviewUrl,
	type OrderStatusEmailSender,
	sendOrderStatusEmail,
} from "@/modules/orders/notifications/sendOrderStatusNotification";
import { accrueOrderRewards } from "@/modules/orders/orderRewards";
import { DomainError } from "@/shared/errors";
import { orderEvents } from "@/shared/infra/OrderEvents";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { WhatsAppSender } from "@/shared/infra/whatsapp";
import type { DeliveryReturn, UpdateDeliveryStatusBody } from "../dtos";
import { DeliveryErrors } from "../errors";

const VALID_TRANSITIONS: Record<string, string[]> = {
	a_caminho: ["entregue", "falhou"],
	aceita: ["a_caminho", "recusada"],
	atribuida: ["aceita", "recusada"],
};

const ORDER_STATUS_MAP: Record<string, string> = {
	a_caminho: "saiu_para_entrega",
	entregue: "entregue",
};

export class UpdateDeliveryStatus {
	constructor(
		private readonly prisma: PrismaInstance,
		private readonly whatsApp: WhatsAppSender,
		private readonly emailSender?: OrderStatusEmailSender,
	) {}

	/** A courier moves only their own deliveries; `unitIds` leaves only those of the units within reach of the rest. */
	async execute(
		companyId: string | null,
		userId: string,
		deliveryId: string,
		data: UpdateDeliveryStatusBody,
		isCourier: boolean,
		unitIds?: string[],
	): Promise<DeliveryReturn> {
		const { failureReason, status } = data;

		const delivery = await this.prisma.delivery.findFirst({
			include: {
				order: {
					select: {
						buyerFeeTotalCents: true,
						company: {
							select: {
								loyaltyEnabled: true,
								name: true,
								orderStatusEmailTemplates: true,
								orderStatusWhatsAppTemplates: true,
								whatsAppConnection: { select: { connectedPhone: true, sessionName: true } },
							},
						},
						customer: {
							select: {
								notificationEmail: true,
								notificationWhatsApp: true,
								phone: true,
								user: { select: { email: true, name: true, phoneNumber: true } },
							},
						},
						customerId: true,
						deliveryCode: true,
						deliveryMethod: true,
						displayNumber: true,
						id: true,
						status: true,
						total: true,
						unit: {
							select: {
								cashbackPercent: true,
								loyaltyEnabled: true,
								loyaltyPointsRate: true,
								name: true,
								slug: true,
								whatsAppConnection: { select: { connectedPhone: true, sessionName: true } },
							},
						},
					},
				},
			},
			where: {
				...(companyId ? { companyId } : {}),
				...(unitIds && !isCourier ? { unitId: { in: unitIds } } : {}),
				id: deliveryId,
			},
		});
		if (!delivery) throw new DomainError(DeliveryErrors.DELIVERY_NOT_FOUND);

		if (isCourier && delivery.courierId !== userId) throw new DomainError(DeliveryErrors.FORBIDDEN_COURIER);

		const allowed = VALID_TRANSITIONS[delivery.status];
		if (!allowed?.includes(status)) throw new DomainError(DeliveryErrors.INVALID_TRANSITION);
		const reason = failureReason?.trim();
		if (status === "falhou" && !reason) throw new DomainError(DeliveryErrors.FAILURE_REASON_REQUIRED);
		// Cancelling released the stock and may have refunded the customer: only the panel reopens the order.
		if (ORDER_STATUS_MAP[status] && delivery.order.status === "cancelado")
			throw new DomainError(DeliveryErrors.INVALID_TRANSITION);

		const now = new Date();
		const timestamps: Record<string, Date> = {};
		if (status === "aceita") timestamps.acceptedAt = now;
		if (status === "a_caminho") timestamps.departedAt = now;
		if (status === "entregue") timestamps.deliveredAt = now;

		const order = delivery.order;
		const notificationStatus = ORDER_STATUS_MAP[status];
		const templates = order.company.orderStatusWhatsAppTemplates as Record<
			string,
			string | OrderStatusWhatsAppTemplate
		> | null;
		const emailTemplates = order.company.orderStatusEmailTemplates as Record<
			string,
			OrderStatusEmailTemplate
		> | null;
		const variables = {
			companyName: order.company.name,
			customerName: order.customer.user?.name,
			deliveryCode: order.deliveryCode,
			deliveryMethod: order.deliveryMethod,
			totalCents: order.total,
			unitName: order.unit.name,
		};
		const reviewUrl = status === "entregue" ? getOrderReviewUrl(order.unit.slug, order.id) : undefined;

		const updated = await this.prisma.$transaction(async tx => {
			const result = await tx.delivery.update({
				data: {
					status,
					...timestamps,
					...(status === "falhou" ? { failureReason: reason } : {}),
				},
				where: { id: deliveryId },
			});
			if (notificationStatus) {
				await tx.order.update({
					data: { status: notificationStatus },
					where: { id: delivery.orderId },
				});
				await dispatchOrderStatusWhatsApp({
					companyId: delivery.companyId,
					companyWhatsAppSession: order.company.whatsAppConnection?.connectedPhone
						? order.company.whatsAppConnection.sessionName
						: null,
					customer: order.customer,
					deduplicationKey: `delivery-status:${deliveryId}:${status}:${now.getTime()}`,
					deliveryMethod: order.deliveryMethod,
					orderId: delivery.orderId,
					orderNumber: order.displayNumber,
					prisma: tx,
					status: notificationStatus,
					templates,
					unitId: delivery.unitId,
					unitWhatsAppSession: order.unit.whatsAppConnection?.connectedPhone
						? order.unit.whatsAppConnection.sessionName
						: null,
					variables,
					whatsApp: this.whatsApp,
				});
				if (notificationStatus === "entregue")
					await accrueOrderRewards(tx, delivery.order, delivery.order.unit, delivery.order.company);
			}
			return result;
		});

		if (notificationStatus) {
			orderEvents.publish(delivery.companyId, delivery.unitId);
			await sendOrderStatusEmail({
				customer: order.customer,
				deliveryMethod: order.deliveryMethod,
				emailSender: this.emailSender,
				emailTemplates,
				orderId: delivery.orderId,
				orderNumber: order.displayNumber,
				reviewUrl,
				status: notificationStatus,
				templates,
				variables,
			});
		}

		return updated;
	}
}
