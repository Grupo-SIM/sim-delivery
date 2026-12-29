import type { GetOrdersMine200 } from "@/lib/api/generated/api";
import { createdAt } from "../../company";
import { defineDomain, type Wire } from "../domain";

/** Orders as the customer sees them; the panel's board is in `orders`. */
const customerOrders = defineDomain(
	"customer-orders",
	({ scenario: { company } }) => ({
		orders: [
			{
				createdAt,
				deliveryMethod: "delivery",
				displayNumber: 42,
				id: "order",
				itemsCount: 1,
				status: "recebido",
				total: 2500,
				unitName: company.unit,
				unitSlug: "centro",
			},
		] as Wire<GetOrdersMine200>,
		quote: {
			baseAmountCents: 2500,
			buyerFeeTotalCents: 0,
			embeddedFeeTotalCents: 0,
			fees: [],
			totalAmountCents: 2500,
			visibleFeeTotalCents: 0,
		},
	}),
	{
		"GET /orders/mine": (_, state) => state.orders,
		"POST /orders/fees/quote": (_, state) => state.quote,
	},
);
export default customerOrders;
