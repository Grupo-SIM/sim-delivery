const DEFAULT_ORDER_STATUS_MESSAGES: Record<string, Record<string, string>> = {
	delivery: {
		cancelado: "Seu pedido {{orderNumber}} foi cancelado.\nMotivo: {{reason}}",
		em_preparo: "Seu pedido {{orderNumber}} já está sendo preparado com carinho. Assim que ficar pronto, seguirá para entrega.",
		entregue: "Seu pedido {{orderNumber}} chegou até você. Esperamos que aproveite cada detalhe!",
		pronto: "Seu pedido {{orderNumber}} está pronto e logo seguirá para entrega.",
		recebido: "Recebemos seu pedido {{orderNumber}} e ele já entrou na fila de preparo.",
		reajuste_prazo: "O prazo do seu pedido {{orderNumber}} foi reajustado. Nova previsão: {{estimatedMinutes}} minutos.",
		saiu_para_entrega: "Seu pedido {{orderNumber}} saiu para entrega e está a caminho.",
	},
	pickup: {
		cancelado: "Seu pedido {{orderNumber}} foi cancelado.\nMotivo: {{reason}}",
		entregue: "Seu pedido {{orderNumber}} foi retirado. Esperamos que aproveite cada detalhe!",
		em_preparo: "Seu pedido {{orderNumber}} já está sendo preparado com carinho. Avisaremos assim que estiver pronto para retirada.",
		pronto: "Seu pedido {{orderNumber}} está pronto para retirada. Esperamos você!",
		recebido: "Recebemos seu pedido {{orderNumber}} e ele já entrou na fila de preparo.",
		reajuste_prazo: "O prazo do seu pedido {{orderNumber}} foi reajustado. Nova previsão: {{estimatedMinutes}} minutos.",
		retirado: "Seu pedido {{orderNumber}} foi retirado. Esperamos que aproveite cada detalhe!",
	},
};

export interface OrderMessageVariables {
	companyName?: string | null;
	customerName?: string | null;
	deliveryCode?: string | null;
	deliveryMethod?: string | null;
	estimatedMinutes?: number | null;
	totalCents?: number | null;
	unitName?: string | null;
}

/** Replaces every order placeholder ({{orderId}}, {{customerName}}, ...) in a notification text. */
export function applyOrderVariables(text: string, orderNumber: number, variables: OrderMessageVariables = {}): string {
	const firstName = variables.customerName?.trim().split(/\s+/)[0] ?? "";
	const total =
		typeof variables.totalCents === "number"
			? new Intl.NumberFormat("pt-BR", { currency: "BRL", style: "currency" }).format(variables.totalCents / 100)
			: "";
	const method = variables.deliveryMethod === "pickup" ? "retirada" : variables.deliveryMethod ? "entrega" : "";
	return text
		.replaceAll("{{orderId}}", `#${orderNumber}`)
		.replaceAll("{{orderNumber}}", `#${orderNumber}`)
		.replaceAll("{{customerName}}", firstName)
		.replaceAll("{{companyName}}", variables.companyName?.trim() ?? "")
		.replaceAll("{{unitName}}", variables.unitName?.trim() ?? "")
		.replaceAll("{{deliveryCode}}", variables.deliveryCode ?? "")
		.replaceAll("{{deliveryMethod}}", method)
		.replaceAll("{{estimatedMinutes}}", variables.estimatedMinutes ? String(variables.estimatedMinutes) : "")
		.replaceAll("{{total}}", total);
}

export function formatOrderStatusMessage(
	template: string | undefined,
	status: string,
	orderNumber: number,
	deliveryMethod = "delivery",
	cancelReason?: string | null,
	variables?: OrderMessageVariables,
): string {
	const orderReference = `#${orderNumber}`;
	const message = applyOrderVariables(
		template ??
		DEFAULT_ORDER_STATUS_MESSAGES[deliveryMethod]?.[status] ??
		`Atualização do pedido ${orderReference}: ${status}.`,
		orderNumber,
		variables,
	);
	const reason = cancelReason?.trim();
	return message
		.replaceAll("Motivo: {{reason}}", reason ? `Motivo: ${reason}` : "")
		.replaceAll("{{reason}}", reason ?? "")
		.replace(/\n{3,}/g, "\n\n")
		.trimEnd();
}
