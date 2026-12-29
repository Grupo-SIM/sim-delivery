import { createdAt } from "../../company";
import { defineDomain, findOr404, newId, refuse } from "../domain";
import customerOrders from "./customer-orders";

const review = (body: { comment?: string; orderId: string; rating: number }, companyId: string) => ({
	comment: body.comment ?? null,
	companyId,
	createdAt,
	customerId: "customer",
	customerName: "Maria Silva",
	id: newId("review"),
	orderId: body.orderId,
	rating: body.rating,
	updatedAt: createdAt,
});

/** Reviews sent by the customer; the panel reads them elsewhere. */
const customerReviews = defineDomain("customer-reviews", () => ({}), {
	"POST /product-reviews": ({ body }, _, context) => {
		const order = findOr404(context.state(customerOrders).orders, body.orderId, "ORDER_NOT_FOUND");
		const item = order.items.find(each => each.productId === body.productId);
		if (!item || order.status !== "entregue") return refuse(422, "NOT_ELIGIBLE");
		if (order.reviewedProductIds.includes(body.productId)) return refuse(409, "ALREADY_REVIEWED");
		order.reviewedProductIds.push(body.productId);
		return {
			...review(body, context.scenario.company.slug),
			productId: item.productId,
			productTitle: item.productName,
		};
	},
	"POST /reviews": ({ body }, _, context) => {
		const order = findOr404(context.state(customerOrders).orders, body.orderId, "ORDER_NOT_FOUND");
		if (order.status !== "entregue") return refuse(422, "NOT_ELIGIBLE");
		if (order.hasOrderReview) return refuse(409, "ALREADY_REVIEWED");
		order.hasOrderReview = true;
		return review(body, context.scenario.company.slug);
	},
});
export default customerReviews;
