import { accrueOrderRewards } from "@/modules/orders/orderRewards";
import { DomainError } from "@/shared/errors";
import { orderEvents } from "@/shared/infra/OrderEvents";
import type { PrismaInstance } from "@/shared/infra/sql";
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
	constructor(private readonly prisma: PrismaInstance) {}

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
					include: {
						company: { select: { loyaltyEnabled: true } },
						unit: { select: { cashbackPercent: true, loyaltyEnabled: true, loyaltyPointsRate: true } },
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

		const updated = await this.prisma.$transaction(async tx => {
			const result = await tx.delivery.update({
				data: {
					status,
					...timestamps,
					...(status === "falhou" ? { failureReason: reason } : {}),
				},
				where: { id: deliveryId },
			});
			if (ORDER_STATUS_MAP[status]) {
				await tx.order.update({
					data: { status: ORDER_STATUS_MAP[status] },
					where: { id: delivery.orderId },
				});
				if (ORDER_STATUS_MAP[status] === "entregue")
					await accrueOrderRewards(tx, delivery.order, delivery.order.unit, delivery.order.company);
			}
			return result;
		});
		if (ORDER_STATUS_MAP[status]) orderEvents.publish(delivery.companyId, delivery.unitId);

		return updated;
	}
}
