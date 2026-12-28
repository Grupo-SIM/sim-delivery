import { createHash } from "node:crypto";
import type { OrderStatusEmailTemplate, OrderStatusWhatsAppTemplate } from "@/modules/branding/dtos";
import { freezeEstimateWindow } from "@/modules/orders/estimateDelivery";
import {
	dispatchOrderStatusWhatsApp,
	type OrderStatusEmailSender,
	sendOrderStatusEmail,
} from "@/modules/orders/notifications/sendOrderStatusNotification";
import { DomainError } from "@/shared/errors";
import { orderEvents } from "@/shared/infra/OrderEvents";
import type { PrismaInstance } from "@/shared/infra/sql";
import { createWhatsAppProvider, type WhatsAppSender } from "@/shared/infra/whatsapp";
import { resolveMetaTracking } from "@/shared/resolve-meta-tracking";
import { PaymentErrors } from "../errors";

export class ConfirmPayment {
	constructor(
		private readonly prisma: PrismaInstance,
		private readonly emailSender?: OrderStatusEmailSender,
		private readonly whatsApp: WhatsAppSender = createWhatsAppProvider(),
	) {}

	async execute(token: string, expectedSimpayPaymentId?: string): Promise<boolean> {
		const payment = await this.prisma.payment.findUnique({ where: { token } });
		if (!payment) throw new DomainError(PaymentErrors.PAYMENT_NOT_FOUND);

		const order = await this.prisma.order.findUniqueOrThrow({
			include: {
				company: {
					select: {
						loyaltyEnabled: true,
						metaCapiToken: true,
						metaPixelId: true,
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
						user: { select: { email: true, emailVerified: true, name: true, phoneNumber: true } },
					},
				},
				items: true,
				unit: { include: { whatsAppConnection: { select: { connectedPhone: true, sessionName: true } } } },
			},
			where: { id: payment.orderId },
		});

		const commercialTotal = Math.max(0, order.total - (order.buyerFeeTotalCents ?? 0));
		const loyaltyActive = order.company.loyaltyEnabled && order.unit.loyaltyEnabled;
		const earnedCashbackCents = loyaltyActive
			? Math.floor((commercialTotal * order.unit.cashbackPercent) / 100)
			: 0;
		const earnedLoyaltyPoints = loyaltyActive
			? Math.floor((commercialTotal * order.unit.loyaltyPointsRate) / 100)
			: 0;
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
			customerName: order.customer.user.name ?? "",
			deliveryCode: order.deliveryCode,
			deliveryMethod: order.deliveryMethod,
			estimatedMinutes: order.unit.prepTimeMaxMinutes ?? order.unit.prepTimeMinMinutes,
			totalCents: order.total,
			unitName: order.unit.name,
		};

		const confirmed = await this.prisma.$transaction(async tx => {
			// Webhooks can be retried or delivered concurrently. Claiming the pending
			// row inside the transaction ensures rewards and order transition run once.
			const confirmedAt = new Date();
			const { count } = await tx.payment.updateMany({
				data: { confirmedAt, status: "confirmed" },
				where: {
					id: payment.id,
					...(expectedSimpayPaymentId ? { simpayPaymentId: expectedSimpayPaymentId } : {}),
					status: "pending",
				},
			});
			if (count === 0) return false;

			const attribution = order.marketingAttribution as {
				consent?: boolean;
				consentVersion?: string;
				consentedAt?: string;
				deviceId?: string;
				fbp?: string;
				fbc?: string;
				sourceUrl?: string;
				ip?: string;
				userAgent?: string;
			} | null;
			const tracking = resolveMetaTracking(order.company, order.unit);
			if (
				(payment.method === "pix" || payment.method === "credit_card") &&
				order.total > 0 &&
				attribution?.consent === true &&
				attribution.consentVersion &&
				attribution.consentedAt &&
				tracking.metaPixelId &&
				tracking.metaCapiToken
			) {
				const hash = (value: string) => createHash("sha256").update(value).digest("hex");
				const phone = (order.customer.phone ?? order.customer.user.phoneNumber ?? "").replace(/\D/g, "");
				const normalizedPhone = phone.length === 10 || phone.length === 11 ? `55${phone}` : phone;
				const email = order.customer.user.email.trim().toLowerCase();
				const names = (order.customer.user.name ?? "")
					.trim()
					.toLowerCase()
					.normalize("NFD")
					.replace(/[\u0300-\u036f]/g, "")
					.replace(/[^a-z\s]/g, "")
					.trim()
					.split(/\s+/);
				const eventId = `purchase_${order.id}`;
				await tx.marketingEvent.upsert({
					create: {
						companyId: order.companyId,
						eventId,
						eventName: "Purchase",
						eventTime: confirmedAt,
						orderId: order.id,
						payload: {
							action_source: "website",
							custom_data: {
								content_ids: order.items.map(item => item.productId),
								content_type: "product",
								contents: order.items.map(item => ({
									id: item.productId,
									item_price: item.unitPrice / 100,
									quantity: item.quantity,
								})),
								currency: "BRL",
								num_items: order.items.reduce((sum, item) => sum + item.quantity, 0),
								order_id: order.id,
								payment_method: payment.method === "credit_card" ? "card" : "pix",
								value: order.total / 100,
							},
							event_id: eventId,
							event_name: "Purchase",
							event_source_url: attribution.sourceUrl,
							event_time: Math.floor(confirmedAt.getTime() / 1000),
							user_data: {
								client_ip_address: attribution.ip,
								client_user_agent: attribution.userAgent,
								country: [hash("br")],
								em:
									order.customer.user.emailVerified && !email.endsWith("@phone.local")
										? [hash(email)]
										: undefined,
								external_id: [
									hash(order.customerId),
									...(attribution.deviceId ? [hash(attribution.deviceId)] : []),
								],
								fbc: attribution.fbc,
								fbp: attribution.fbp,
								fn: names[0] ? [hash(names[0])] : undefined,
								ln: names.length > 1 ? [hash(names.slice(1).join(" "))] : undefined,
								ph: normalizedPhone ? [hash(normalizedPhone)] : undefined,
							},
						},
						paymentMethod: payment.method === "credit_card" ? "card" : "pix",
					},
					update: {},
					where: { orderId_eventName: { eventName: "Purchase", orderId: order.id } },
				});
			}
			const window =
				order.estimatedMinMinutes !== null && order.estimatedMaxMinutes !== null
					? freezeEstimateWindow(
							confirmedAt,
							{ maxMinutes: order.estimatedMaxMinutes, minMinutes: order.estimatedMinMinutes },
							order.unit.prepTimeMaxMinutes ?? order.unit.prepTimeMinMinutes ?? 0,
						)
					: null;
			await tx.order.update({
				data: {
					status: "recebido",
					...(window
						? {
								estimatedDeliveryFromAt: window.from,
								estimatedDeliveryToAt: window.to,
								estimatedPrepEndAt: window.prepEnd,
							}
						: {}),
				},
				where: { id: order.id },
			});
			const statusEvent = await tx.orderStatusEvent?.create({
				data: { orderId: order.id, status: "recebido" },
			});
			await dispatchOrderStatusWhatsApp({
				companyId: order.companyId,
				companyWhatsAppSession: order.company.whatsAppConnection?.connectedPhone
					? order.company.whatsAppConnection.sessionName
					: null,
				customer: order.customer,
				deduplicationKey: statusEvent?.id
					? `order-status:${statusEvent.id}`
					: `payment-confirmed:${payment.id}`,
				deliveryMethod: order.deliveryMethod,
				orderId: order.id,
				orderNumber: order.displayNumber,
				prisma: tx,
				status: "recebido",
				templates,
				unitId: order.unitId,
				unitWhatsAppSession: order.unit.whatsAppConnection?.connectedPhone
					? order.unit.whatsAppConnection.sessionName
					: null,
				variables,
				whatsApp: this.whatsApp,
			});

			if (earnedCashbackCents > 0) {
				await tx.cashbackLedger.create({
					data: {
						amount: earnedCashbackCents,
						customerId: order.customerId,
						orderId: order.id,
						type: "accrual",
					},
				});
			}

			if (earnedLoyaltyPoints > 0) {
				await tx.loyaltyLedger.create({
					data: {
						amount: earnedLoyaltyPoints,
						customerId: order.customerId,
						orderId: order.id,
						type: "earn",
					},
				});
			}

			return true;
		});

		if (!confirmed) return false;
		orderEvents.publish(order.companyId, order.unitId);

		await sendOrderStatusEmail({
			customer: order.customer,
			deliveryMethod: order.deliveryMethod,
			emailSender: this.emailSender,
			emailTemplates,
			orderId: order.id,
			orderNumber: order.displayNumber,
			status: "recebido",
			templates,
			variables,
		});

		return true;
	}
}
