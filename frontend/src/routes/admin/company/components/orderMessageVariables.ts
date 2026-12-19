export const ORDER_MESSAGE_VARIABLES = [
	"orderId",
	"customerName",
	"total",
	"deliveryCode",
	"deliveryMethod",
	"unitName",
	"companyName",
] as const;

export type OrderMessageVariable = (typeof ORDER_MESSAGE_VARIABLES)[number];

export function applyPreviewVariables(text: string, companyName: string, reason?: string): string {
	const samples: Record<OrderMessageVariable | "estimatedMinutes", string> = {
		companyName,
		customerName: "Maria",
		deliveryCode: "4821",
		deliveryMethod: "entrega",
		estimatedMinutes: "30",
		orderId: "#154",
		total: "R$ 89,90",
		unitName: "Unidade Centro",
	};
	let result = text.replaceAll("{{estimatedMinutes}}", samples.estimatedMinutes);
	for (const variable of ORDER_MESSAGE_VARIABLES) result = result.replaceAll(`{{${variable}}}`, samples[variable]);
	return reason === undefined ? result : result.replaceAll("{{reason}}", reason);
}
