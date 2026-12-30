import type { GetDeliveries200 } from "@/lib/api/generated/api";
import { type Company, createdAt, unitId } from "../../company";
import { defineDomain, findOr404, newId, refuse, type Wire } from "../domain";
import orders from "./orders";

export type Delivery = Wire<GetDeliveries200[number]>;

/** A delivery the signed-in courier ("user") was just given. */
export function makeDelivery(company: Company, changes: Partial<Delivery> = {}): Delivery {
	return {
		acceptedAt: null,
		assignedAt: createdAt,
		companyId: company.slug,
		courierId: "user",
		courierName: "Carlos Entrega",
		createdAt,
		deliveredAt: null,
		departedAt: null,
		failureReason: null,
		id: "delivery",
		order: {
			address: {
				addressLine: "Rua das Flores",
				city: "Recife",
				complement: "Apto 2",
				neighborhood: "Boa Vista",
				number: "77",
				state: "PE",
				zipCode: "50050000",
			},
			customerName: "Maria Silva",
			deliveryMethod: "delivery",
			id: "order",
			items: [{ id: "item", note: null, productName: "Bolo de rolo", quantity: 2 }],
			total: 4500,
		},
		orderId: "order",
		status: "atribuida",
		unitId: unitId(company),
		unitName: company.unit,
		updatedAt: createdAt,
		...changes,
	};
}

/** What the write operations answer: the record without the order and the names. */
const recordOf = ({ courierName: _, order: __, unitName: ___, ...record }: Delivery) => record;

const NEXT: Record<string, string[]> = {
	a_caminho: ["entregue", "falhou"],
	aceita: ["a_caminho", "recusada"],
	atribuida: ["aceita", "recusada"],
};

const deliveries = defineDomain(
	"deliveries",
	({ scenario: { company } }) => ({
		/** Names of the couriers a delivery can be given to, by id. */
		couriers: { courier: "Carlos Entrega" } as Record<string, string>,
		deliveries: [makeDelivery(company)],
	}),
	{
		"GET /deliveries": ({ query }, state) =>
			state.deliveries.filter(each => !query.get("courierId") || each.courierId === query.get("courierId")),
		"PATCH /deliveries/{deliveryId}/status": ({ body, params }, state) => {
			const delivery = findOr404(state.deliveries, params.deliveryId!, "DELIVERY_NOT_FOUND");
			if (!NEXT[delivery.status]?.includes(body.status)) return refuse(409, "INVALID_TRANSITION");
			if (body.status === "falhou") {
				const reason = typeof body.failureReason === "string" ? body.failureReason.trim() : "";
				if (!reason) return refuse(400, "FAILURE_REASON_REQUIRED");
				delivery.failureReason = reason;
			}
			delivery.status = body.status;
			return recordOf(delivery);
		},
		"POST /deliveries": ({ body }, state, context) => {
			const order = findOr404(context.state(orders).orders, body.orderId, "ORDER_NOT_FOUND");
			const courierName = state.couriers[body.courierId];
			if (!courierName) return refuse(404, "COURIER_NOT_FOUND");
			const delivery = makeDelivery(context.scenario.company, {
				courierId: body.courierId,
				courierName,
				id: newId("delivery"),
				orderId: order.id,
				unitId: order.unitId,
				unitName: order.unitName,
			});
			state.deliveries.push(delivery);
			order.delivery = { courierId: body.courierId, courierName, id: delivery.id };
			return recordOf(delivery);
		},
	},
);
export default deliveries;
