import type { OrderStatusEmailTemplate, OrderStatusWhatsAppTemplate } from "@/modules/branding/dtos";
import { getOrderStatusEmailTemplate } from "@/modules/branding/orderStatusEmailTemplates";
import { getOrderStatusWhatsAppTemplate } from "@/modules/branding/orderStatusWhatsAppTemplates";
import { OrderStatusEmail } from "@/shared/infra/emails";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { WhatsAppSender } from "@/shared/infra/whatsapp";
import { dispatchWhatsApp } from "@/shared/infra/whatsapp";
import {
	applyOrderVariables,
	formatOrderStatusMessage,
	type OrderMessageVariables,
} from "../order-status-message";

export interface OrderStatusEmailSender {
	send(input: {
		message: string;
		orderId: string;
		orderNumber: number;
		reviewUrl?: string;
		status: string;
		subtitle: string;
		title: string;
		to: string;
	}): Promise<void>;
}

export interface OrderStatusNotificationCustomer {
	notificationEmail?: boolean;
	notificationWhatsApp?: boolean;
	phone?: string | null;
	user?: { email?: string | null; phoneNumber?: string | null } | null;
}

interface SendOrderStatusNotificationInput {
	cancelReason?: string | null;
	companyId: string;
	customer: OrderStatusNotificationCustomer;
	deliveryMethod: string;
	emailTemplates?: Record<string, OrderStatusEmailTemplate> | null;
	emailSender?: OrderStatusEmailSender;
	message?: string;
	orderId: string;
	orderNumber: number;
	reviewUrl?: string;
	status: string;
	unitId: string;
	variables?: OrderMessageVariables;
	companyWhatsAppSession?: string | null;
	unitWhatsAppSession?: string | null;
	templates?: Record<string, string | OrderStatusWhatsAppTemplate> | null;
	whatsApp: WhatsAppSender;
}

type SendOrderStatusEmailInput = Omit<
	SendOrderStatusNotificationInput,
	"companyId" | "companyWhatsAppSession" | "unitId" | "unitWhatsAppSession" | "whatsApp"
>;

interface DispatchOrderStatusWhatsAppInput extends SendOrderStatusNotificationInput {
	deduplicationKey: string;
	prisma: Pick<PrismaInstance, "whatsAppNotification">;
}

const defaultEmailSender: OrderStatusEmailSender = {
	send: input => new OrderStatusEmail(input).send(),
};

export function getOrderStatusNotificationMessage({
	cancelReason,
	deliveryMethod,
	message: messageOverride,
	orderNumber,
	status,
	templates,
	variables,
}: Pick<
	SendOrderStatusNotificationInput,
	"cancelReason" | "deliveryMethod" | "message" | "orderNumber" | "status" | "templates" | "variables"
>): string {
	return (
		messageOverride ??
		formatOrderStatusMessage(
			getOrderStatusWhatsAppTemplate(templates, status).message?.trim() || undefined,
			status,
			orderNumber,
			deliveryMethod,
			cancelReason,
			variables,
		)
	);
}

export function getOrderStatusEmailMessage({
	cancelReason,
	deliveryMethod,
	emailTemplates,
	message: messageOverride,
	orderNumber,
	status,
	templates,
	variables,
}: Pick<
	SendOrderStatusNotificationInput,
	| "cancelReason"
	| "deliveryMethod"
	| "emailTemplates"
	| "message"
	| "orderNumber"
	| "status"
	| "templates"
	| "variables"
>): string {
	const emailTemplate = getOrderStatusEmailTemplate(emailTemplates, status).message?.trim();
	const whatsAppTemplate = getOrderStatusWhatsAppTemplate(templates, status).message?.trim();
	const template = messageOverride ?? (emailTemplate || whatsAppTemplate || undefined);
	return formatOrderStatusMessage(template, status, orderNumber, deliveryMethod, cancelReason, variables);
}

/** Link of the review screen for a finished order. */
export function getOrderReviewUrl(unitSlug: string, orderId: string): string {
	const url = new URL(`/${unitSlug}/rate`, process.env.APP_URL);
	url.searchParams.set("orderId", orderId);
	return url.toString();
}

export function getOrderStatusEmailContent(
	emailTemplates: Record<string, OrderStatusEmailTemplate> | null | undefined,
	status: string,
	orderNumber: number,
	variables?: OrderMessageVariables,
) {
	const template = getOrderStatusEmailTemplate(emailTemplates, status);
	const replaceOrderId = (value: string) => applyOrderVariables(value, orderNumber, variables);
	return {
		subtitle: replaceOrderId(template.subtitle?.trim() || "Acompanhe seu pedido"),
		title: replaceOrderId(template.title?.trim() || "Atualização do pedido {{orderId}}"),
	};
}

export async function dispatchOrderStatusWhatsApp({
	cancelReason,
	customer,
	companyId,
	deduplicationKey,
	deliveryMethod,
	message: messageOverride,
	orderId,
	orderNumber,
	prisma,
	status,
	templates,
	variables,
	whatsApp,
	unitId,
	unitWhatsAppSession,
	companyWhatsAppSession,
}: DispatchOrderStatusWhatsAppInput): Promise<void> {
	const phone = customer.phone ?? customer.user?.phoneNumber;
	const sessionName = unitWhatsAppSession ?? companyWhatsAppSession;
	if (customer.notificationWhatsApp === false || !phone || !sessionName) return;
	const message = getOrderStatusNotificationMessage({
		cancelReason,
		deliveryMethod,
		message: messageOverride,
		orderNumber,
		status,
		templates,
		variables,
	});
	const { attachments = [] } = getOrderStatusWhatsAppTemplate(templates, status);
	await dispatchWhatsApp({
		attachments,
		companyId,
		deduplicationKey,
		message,
		orderId,
		orderStatus: status,
		phone,
		prisma,
		provider: whatsApp,
		sessionName,
		unitId,
	});
}

export async function sendOrderStatusEmail({
	cancelReason,
	customer,
	deliveryMethod,
	emailTemplates,
	emailSender = defaultEmailSender,
	message: messageOverride,
	orderId,
	orderNumber,
	reviewUrl,
	status,
	templates,
	variables,
}: SendOrderStatusEmailInput): Promise<void> {
	if (customer.notificationEmail === false || !customer.user?.email) return;
	const message = getOrderStatusEmailMessage({
		cancelReason,
		deliveryMethod,
		emailTemplates,
		message: messageOverride,
		orderNumber,
		status,
		templates,
		variables,
	});
	const content = getOrderStatusEmailContent(emailTemplates, status, orderNumber, variables);
	try {
		await emailSender.send({
			message,
			orderId,
			orderNumber,
			...(reviewUrl ? { reviewUrl } : {}),
			status,
			...content,
			to: customer.user.email,
		});
	} catch (error) {
		console.error("Failed to send order status email", error);
	}
}

/** Sends one order update through every notification channel enabled by the customer. */
export async function sendOrderStatusNotification({
	cancelReason,
	customer,
	deliveryMethod,
	emailTemplates,
	emailSender = defaultEmailSender,
	message: messageOverride,
	orderId,
	orderNumber,
	reviewUrl,
	status,
	templates,
	variables,
	whatsApp,
}: SendOrderStatusNotificationInput): Promise<void> {
	const whatsAppMessage = getOrderStatusNotificationMessage({
		cancelReason,
		deliveryMethod,
		message: messageOverride,
		orderNumber,
		status,
		templates,
		variables,
	});
	const emailMessage = getOrderStatusEmailMessage({
		cancelReason,
		deliveryMethod,
		emailTemplates,
		message: messageOverride,
		orderNumber,
		status,
		templates,
		variables,
	});
	const emailContent = getOrderStatusEmailContent(emailTemplates, status, orderNumber, variables);
	const phone = customer.phone ?? customer.user?.phoneNumber;
	const deliveries: Promise<void>[] = [];

	if (customer.notificationWhatsApp !== false && phone) {
		deliveries.push(
			whatsApp.sendMessage(phone, {
				attachments: getOrderStatusWhatsAppTemplate(templates, status).attachments,
				text: whatsAppMessage,
			}),
		);
	}
	if (customer.notificationEmail !== false && customer.user?.email) {
		deliveries.push(
			emailSender.send({
				message: emailMessage,
				orderId,
				orderNumber,
				...(reviewUrl ? { reviewUrl } : {}),
				status,
				...emailContent,
				to: customer.user.email,
			}),
		);
	}

	await Promise.allSettled(deliveries);
}
