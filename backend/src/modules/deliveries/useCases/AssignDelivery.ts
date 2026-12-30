import { DomainError } from "@/shared/errors";
import { orderEvents } from "@/shared/infra/OrderEvents";
import type { PrismaInstance } from "@/shared/infra/sql";
import type { AssignDeliveryBody, DeliveryReturn } from "../dtos";
import { DeliveryErrors } from "../errors";

const ASSIGNABLE_ORDER_STATUSES = new Set(["recebido", "em_preparo", "pronto", "saiu_para_entrega"]);
const CLOSED_WITHOUT_DELIVERY = new Set(["falhou", "recusada"]);

export class AssignDelivery {
	constructor(private readonly prisma: PrismaInstance) {}

	/** `unitIds` leaves only the orders of those units within reach. */
	async execute(
		companyId: string | null,
		data: AssignDeliveryBody,
		unitIds?: string[],
	): Promise<DeliveryReturn> {
		const { courierId, orderId } = data;

		const order = await this.prisma.order.findFirst({
			where: {
				...(companyId ? { companyId } : {}),
				...(unitIds ? { unitId: { in: unitIds } } : {}),
				id: orderId,
			},
		});
		if (!order) throw new DomainError(DeliveryErrors.ORDER_NOT_FOUND);
		if (order.deliveryMethod !== "delivery") throw new DomainError(DeliveryErrors.ORDER_NOT_DELIVERY);
		if (!ASSIGNABLE_ORDER_STATUSES.has(order.status))
			throw new DomainError(DeliveryErrors.INVALID_TRANSITION);

		const courier = await this.prisma.user.findFirst({
			where: { companyId: order.companyId, id: courierId, role: "courier" },
		});
		const courierUnit = courier
			? await this.prisma.staffUnit.findUnique({
					where: { userId_unitId: { unitId: order.unitId, userId: courierId } },
				})
			: null;
		if (!courierUnit) throw new DomainError(DeliveryErrors.COURIER_NOT_AVAILABLE);

		const existing = await this.prisma.delivery.findUnique({ where: { orderId } });
		if (existing) {
			// A refused or failed delivery starts over; otherwise nobody could accept it again.
			const restarted = CLOSED_WITHOUT_DELIVERY.has(existing.status)
				? {
						acceptedAt: null,
						assignedAt: new Date(),
						departedAt: null,
						failureReason: null,
						status: "atribuida",
					}
				: {};
			const updated = await this.prisma.delivery.update({
				data: { courierId, ...restarted },
				where: { id: existing.id },
			});
			orderEvents.publish(order.companyId, order.unitId);
			return updated;
		}

		const delivery = await this.prisma.delivery.create({
			data: {
				companyId: order.companyId,
				courierId,
				orderId,
				unitId: order.unitId,
			},
		});

		orderEvents.publish(order.companyId, order.unitId);
		return delivery;
	}
}
