import type { OrderStatusEmailTemplate, OrderStatusWhatsAppTemplate } from "@/modules/branding/dtos";
import { InventoryLifecycle } from "@/modules/inventory/lifecycle";
import type { RefundPayment } from "@/modules/payments/useCases";
import { UserErrors } from "@/modules/users/errors";
import { DomainError } from "@/shared/errors";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { WhatsAppSender } from "@/shared/infra/whatsapp";
import type { Role } from "@/shared/permissions";
import type { OrderReturn, UpdateOrderStatusBody } from "../dtos";
import { OrderErrors } from "../errors";
import { shiftEstimateWindow } from "../estimateDelivery";
import {
	dispatchOrderStatusWhatsApp,
	type OrderStatusEmailSender,
	sendOrderStatusEmail,
} from "../notifications/sendOrderStatusNotification";

const NOTIFIABLE = new Set([
	"recebido",
	"em_preparo",
	"pronto",
	"saiu_para_entrega",
	"entregue",
	"retirado",
	"cancelado",
]);
const ESTIMABLE_STATUSES = new Set(["em_preparo"]);
const ESTIMATE_UPDATE_TEMPLATE = "reajuste_prazo";
const STATUS_SEQUENCE = [
	"recebido",
	"em_preparo",
	"pronto",
	"saiu_para_entrega",
	"problema",
	"entregue",
	"retirado",
	"cancelado",
];

/** Orders in these statuses already gave their stock back (see also `CancelExpiredUnpaidOrders`). */
const STOCK_RELEASED = new Set(["cancelado", "falta_de_pagamento"]);

function shouldNotify(current: string, next: string): boolean {
	return NOTIFIABLE.has(next) && STATUS_SEQUENCE.indexOf(next) > STATUS_SEQUENCE.indexOf(current);
}

function getReviewUrl(unitSlug: string, orderId: string): string {
	const url = new URL(`/${unitSlug}/rate`, process.env.APP_URL);
	url.searchParams.set("orderId", orderId);
	return url.toString();
}

export class UpdateOrderStatus {
	constructor(
		private readonly prisma: PrismaInstance,
		private readonly whatsApp: WhatsAppSender,
		private readonly refundPayment?: RefundPayment,
		private readonly emailSender?: OrderStatusEmailSender,
	) {}

	async execute(
		companyId: string | null,
		orderId: string,
		data: UpdateOrderStatusBody,
		role?: Role,
		userId?: string,
	): Promise<OrderReturn> {
		const { status, cancelReason, estimatedMinutes, preparedById, problemReason, refund } = data;

		const order = await this.prisma.order.findFirst({
			include: {
				company: {
					select: {
						name: true,
						orderStatusEmailTemplates: true,
						orderStatusWhatsAppTemplates: true,
						whatsAppConnection: { select: { connectedPhone: true, sessionName: true } },
					},
				},
				customer: { include: { user: { select: { email: true, name: true, phoneNumber: true } } } },
				payment: { select: { simpayPaymentId: true, status: true } },
				unit: {
					select: {
						name: true,
						slug: true,
						whatsAppConnection: { select: { connectedPhone: true, sessionName: true } },
					},
				},
			},
			where: { ...(companyId ? { companyId } : {}), id: orderId },
		});
		if (!order) throw new DomainError(OrderErrors.ORDER_NOT_FOUND);
		if (preparedById !== undefined && role === "courier") {
			throw new DomainError(UserErrors.FORBIDDEN);
		}

		// The customer already got the money back: reopening would have the kitchen prepare an unpaid order.
		if (order.status === "cancelado" && status !== "cancelado" && order.payment?.status === "refunded")
			throw new DomainError(OrderErrors.ORDER_REFUNDED);

		if (status === "problema" && !problemReason) throw new DomainError(OrderErrors.INVALID_TRANSITION);
		if (order.deliveryMethod === "pickup" && status === "saiu_para_entrega")
			throw new DomainError(OrderErrors.INVALID_TRANSITION);

		if (preparedById) {
			const kitchenMember = await this.prisma.user.findFirst({
				where: { companyId: order.companyId, id: preparedById, role: "kitchen" },
			});
			if (!kitchenMember) throw new DomainError(UserErrors.FORBIDDEN);
		}
		const notifiesStatusChange = shouldNotify(order.status, status);
		const notifiesEstimateUpdate =
			order.status === "em_preparo" && status === "em_preparo" && estimatedMinutes !== undefined;
		// A deadline adjustment has its own template; a real status change keeps its status template.
		const notificationStatus = notifiesStatusChange ? status : ESTIMATE_UPDATE_TEMPLATE;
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
			estimatedMinutes,
			totalCents: order.total,
			unitName: order.unit.name,
		};
		const reviewUrl =
			status === "entregue" || status === "retirado" ? getReviewUrl(order.unit.slug, orderId) : undefined;

		const estimatedMinutesDeadline =
			estimatedMinutes !== undefined && ESTIMABLE_STATUSES.has(status)
				? new Date(Date.now() + estimatedMinutes * 60_000)
				: null;
		// A kitchen adjustment only shifts the frozen delivery window when it is a real delay.
		const shiftedWindow =
			estimatedMinutesDeadline &&
			order.estimatedDeliveryFromAt &&
			order.estimatedDeliveryToAt &&
			order.estimatedPrepEndAt
				? shiftEstimateWindow(
						{
							from: order.estimatedDeliveryFromAt,
							prepEnd: order.estimatedPrepEndAt,
							to: order.estimatedDeliveryToAt,
						},
						estimatedMinutesDeadline,
					)
				: null;

		// Before the cancellation, so an order is never left cancelled with the customer still charged: when the
		// gateway refuses, the status stays and staff can retry or register the refund another way.
		if (
			this.refundPayment &&
			order.status !== "cancelado" &&
			status === "cancelado" &&
			(order.payment?.status === "confirmed" || order.payment?.status === "partially_refunded")
		) {
			const requested =
				refund ??
				(order.payment.simpayPaymentId ? { method: "gateway" as const, reason: cancelReason } : undefined);
			if (requested) await this.refundPayment.execute(order.companyId, orderId, requested, userId);
		}

		const updated = await this.prisma.$transaction(async tx => {
			if (!STOCK_RELEASED.has(order.status) && status === "cancelado") {
				const releasedCost = await InventoryLifecycle.release(tx, orderId);
				for (const [orderItemId, costCents] of releasedCost) {
					const item = await tx.orderItem.findUniqueOrThrow({ where: { id: orderItemId } });
					await tx.orderItem.update({
						data: {
							costCents: Math.max(0, (item.costCents ?? 0) - costCents),
							costRecalculatedAt: new Date(),
						},
						where: { id: orderItemId },
					});
				}
			}
			if (STOCK_RELEASED.has(order.status) && status !== "cancelado") {
				const restoredCost = await InventoryLifecycle.restore(tx, orderId, order.unitId);
				for (const [orderItemId, costCents] of restoredCost) {
					const item = await tx.orderItem.findUniqueOrThrow({ where: { id: orderItemId } });
					await tx.orderItem.update({
						data: { costCents: (item.costCents ?? 0) + costCents, costRecalculatedAt: new Date() },
						where: { id: orderItemId },
					});
				}
			}
			if (order.status !== status && status === "em_preparo")
				await InventoryLifecycle.consume(tx, orderId, preparedById ?? undefined);
			const result = await tx.order.update({
				data: {
					cancelReason: status === "cancelado" ? cancelReason || null : null,
					estimatedStatusCompletionAt: estimatedMinutesDeadline,
					...(shiftedWindow
						? {
								estimatedDeliveryFromAt: shiftedWindow.from,
								estimatedDeliveryToAt: shiftedWindow.to,
								estimatedPrepEndAt: shiftedWindow.prepEnd,
							}
						: {}),
					problemReason: status === "problema" ? problemReason : order.problemReason,
					...(preparedById !== undefined ? { preparedById } : {}),
					status,
				},
				include: { items: { include: { optionSnapshots: true } } },
				where: { id: orderId },
			});
			let statusEventId: string | undefined;
			if (order.status !== status) {
				const statusEvent = await tx.orderStatusEvent?.create({
					data: { orderId, status },
				});
				statusEventId = statusEvent?.id;
			}
			if (notifiesStatusChange || notifiesEstimateUpdate) {
				await dispatchOrderStatusWhatsApp({
					cancelReason,
					companyId: order.companyId,
					companyWhatsAppSession: order.company.whatsAppConnection?.connectedPhone
						? order.company.whatsAppConnection.sessionName
						: null,
					customer: order.customer,
					deduplicationKey: statusEventId
						? `order-status:${statusEventId}`
						: `order-estimate:${orderId}:${crypto.randomUUID()}`,
					deliveryMethod: order.deliveryMethod,
					orderId,
					orderNumber: order.displayNumber,
					prisma: tx,
					status: notificationStatus,
					templates,
					unitId: order.unitId,
					unitWhatsAppSession: order.unit.whatsAppConnection?.connectedPhone
						? order.unit.whatsAppConnection.sessionName
						: null,
					variables,
					whatsApp: this.whatsApp,
				});
			}
			return result;
		});

		if (notifiesStatusChange || notifiesEstimateUpdate) {
			await sendOrderStatusEmail({
				cancelReason,
				customer: order.customer,
				deliveryMethod: order.deliveryMethod,
				emailSender: this.emailSender,
				emailTemplates,
				orderId,
				orderNumber: order.displayNumber,
				reviewUrl,
				status: notificationStatus,
				templates,
				variables,
			});
		}

		return { ...updated, items: updated.items.map(item => ({ ...item, options: item.optionSnapshots })) };
	}
}
