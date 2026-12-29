import Elysia, { t } from "elysia";
import { RefundPayment } from "@/modules/payments/useCases";
import { buyerFeeBreakdown } from "@/modules/platformFees/buyerFeeBreakdown";
import { ChargeQuoteUnavailableError, quoteOrderCharge } from "@/modules/platformFees/chargeQuote";
import { AuthGuard, CompanyScopeGuard } from "@/modules/users/guards";
import { DomainError } from "@/shared/errors";
import { GlobalPlugin } from "@/shared/infra/elysia/global";
import { consume } from "@/shared/infra/elysia/rateLimit";
import { orderEvents } from "@/shared/infra/OrderEvents";
import { simpay } from "@/shared/infra/simpay";
import { createWhatsAppProvider } from "@/shared/infra/whatsapp";
import { completeUnitWhere } from "@/shared/resolve-cnpj";
import {
	AdminOrderListReturn,
	ClaimOrderDraftReturn,
	CloseOrdersDayReturn,
	CreateOrderBody,
	CreateOrderDraftBody,
	CustomerOrderListReturn,
	CustomerOrderTrackingReturn,
	GetCustomerOrderQuery,
	GetOriginMetricsQuery,
	ListOrdersQuery,
	OrderDraftReturn,
	OrderReceiptReturn,
	OrderReturn,
	OriginMetricsReturn,
	QuoteOrderFeesBody,
	QuoteOrderFeesReturn,
	UpdateOrderStatusBody,
} from "../../dtos";
import { OrderErrors } from "../../errors";
import {
	ClaimOrderDraft,
	CloseOrdersDay,
	CreateOrder,
	CreateOrderDraft,
	GetCustomerOrder,
	GetOrderReceipt,
	GetOriginMetrics,
	ListCustomerOrders,
	ListOrders,
	UpdateOrderStatus,
} from "../../useCases";

const whatsApp = createWhatsAppProvider();
const encoder = new TextEncoder();
const sseHeaders = {
	"Cache-Control": "no-cache, no-transform",
	Connection: "keep-alive",
	"Content-Type": "text/event-stream",
	"X-Accel-Buffering": "no",
};

function orderChangedEvent(unitId: string): Uint8Array {
	return encoder.encode(`event: orders-changed\ndata: ${JSON.stringify({ unitId })}\n\n`);
}

export const OrdersController = new Elysia({ detail: { tags: ["Orders"] } })
	.use([GlobalPlugin])
	.group("/orders", app =>
		app
			.decorate(({ prisma, ...injected }) => ({
				...injected,
				claimOrderDraft: new ClaimOrderDraft(prisma),
				closeOrdersDay: new CloseOrdersDay(prisma),
				createOrder: new CreateOrder(prisma),
				createOrderDraft: new CreateOrderDraft(prisma),
				getCustomerOrder: new GetCustomerOrder(prisma),
				getOrderReceipt: new GetOrderReceipt(prisma),
				getOriginMetrics: new GetOriginMetrics(prisma),
				listCustomerOrders: new ListCustomerOrders(prisma),
				listOrders: new ListOrders(prisma),
				prisma,
				updateOrderStatus: new UpdateOrderStatus(prisma, whatsApp, new RefundPayment(prisma, simpay)),
			}))
			.get(
				"/events",
				async ({ query, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "orders", "read");
					if (query.unitId) CompanyScopeGuard.authorizeUnit(scope, query.unitId);

					let close = () => undefined;
					const stream = new ReadableStream<Uint8Array>({
						cancel: () => close(),
						start(controller) {
							let closed = false;
							const send = (unitId: string) => {
								if (!closed) controller.enqueue(orderChangedEvent(unitId));
							};
							const unsubscribe = orderEvents.subscribe(scope.companyId!, query.unitId, send);
							const heartbeat = setInterval(() => {
								if (!closed) controller.enqueue(encoder.encode(": keepalive\n\n"));
							}, 25_000);
							const onAbort = () => close();

							close = () => {
								if (closed) return;
								closed = true;
								clearInterval(heartbeat);
								unsubscribe();
								request.signal.removeEventListener("abort", onAbort);
								controller.close();
							};

							request.signal.addEventListener("abort", onAbort, { once: true });
							// Bun 1.3 only sends the headers with the first bytes: without them the board opens at the first heartbeat.
							controller.enqueue(encoder.encode(": connected\n\n"));
						},
					});

					return new Response(stream, { headers: sseHeaders });
				},
				{ query: t.Object({ unitId: t.Optional(t.String({ minLength: 1 })) }) },
			)
			.post(
				"/fees/quote",
				async ({ body, prisma }): Promise<QuoteOrderFeesReturn> => {
					const empty = {
						baseAmountCents: 0,
						buyerFeeTotalCents: 0,
						embeddedFeeTotalCents: 0,
						fees: [],
						totalAmountCents: 0,
						visibleFeeTotalCents: 0,
					};
					const company = await prisma.company.findUnique({
						select: { cnpjSource: true, id: true, slug: true },
						where: { slug: body.slug },
					});
					if (!company) return empty;
					const unit = await prisma.unit.findFirst({
						select: { id: true },
						where: {
							active: true,
							companyId: company.id,
							slug: body.unitSlug,
							...completeUnitWhere(company),
						},
					});
					if (!unit) return empty;
					const associations = await prisma.unitProduct.findMany({
						include: {
							additionalOptions: true,
							optionOverrides: true,
							product: { include: { optionGroups: { include: { options: true } } } },
						},
						where: { id: { in: body.items.map(item => item.unitProductId) }, unitId: unit.id },
					});
					const resolvedItems = body.items.flatMap((item, index) => {
						const association = associations.find(candidate => candidate.id === item.unitProductId);
						if (!association) return [];
						const overrides = new Map(association.optionOverrides.map(value => [value.optionId, value]));
						let optionDelta = 0;
						for (const group of association.product.optionGroups) {
							const options = [
								...group.options.map(option => ({
									...option,
									priceDeltaCents: overrides.get(option.id)?.priceDeltaCents ?? option.priceDeltaCents,
								})),
								...association.additionalOptions.filter(option => option.groupId === group.id),
							];
							const deltas = (item.options ?? []).flatMap(selection => {
								const option = options.find(candidate => candidate.id === selection.optionId);
								return option ? Array.from({ length: selection.quantity }, () => option.priceDeltaCents) : [];
							});
							if (group.priceRule === "highest") optionDelta += deltas.length ? Math.max(...deltas) : 0;
							else if (group.priceRule === "average")
								optionDelta += deltas.length
									? Math.round(deltas.reduce((sum, value) => sum + value, 0) / deltas.length)
									: 0;
							else optionDelta += deltas.reduce((sum, value) => sum + value, 0);
						}
						return [
							{
								key: String(index),
								quantity: item.quantity,
								unitPrice:
									(association.promotionalPriceCents ??
										association.priceCentsOverride ??
										association.product.basePriceCents) + optionDelta,
							},
						];
					});
					if (resolvedItems.length !== body.items.length) throw new DomainError(OrderErrors.INVALID_ITEM);
					// Display quote: the order re-quotes with server-validated discounts before charging.
					const subtotal = resolvedItems.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
					const itemsAmountCents = Math.max(0, subtotal - (body.discountCents ?? 0));
					const deliveryAmountCents = body.deliveryFeeCents ?? 0;
					const quote = await quoteOrderCharge({
						company,
						deliveryAmountCents,
						items: resolvedItems,
						itemsAmountCents,
					}).catch(error => {
						if (error instanceof ChargeQuoteUnavailableError)
							throw new DomainError(OrderErrors.PRICING_UNAVAILABLE, error.message);
						throw error;
					});
					const calculated = await buyerFeeBreakdown(
						prisma,
						company.id,
						resolvedItems,
						quote.additiveFeeCents,
					);
					return {
						baseAmountCents: itemsAmountCents + deliveryAmountCents,
						buyerFeeTotalCents: calculated.buyerFeeTotalCents,
						embeddedFeeTotalCents: calculated.fees
							.filter(fee => fee.displayMode === "embedded")
							.reduce((sum, fee) => sum + fee.amountCents, 0),
						fees: calculated.fees.map(({ fixedValue, percentageValue, ...fee }) => ({
							...fee,
							configuredFixed: fixedValue,
							configuredPercentage: percentageValue,
						})),
						totalAmountCents: quote.totalAmountCents,
						visibleFeeTotalCents: calculated.fees
							.filter(fee => fee.displayMode !== "embedded")
							.reduce((sum, fee) => sum + fee.amountCents, 0),
					};
				},
				{ body: QuoteOrderFeesBody, response: QuoteOrderFeesReturn },
			)
			.get(
				"/",
				async ({ listOrders, query, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "orders", "read");
					if (query.unitId) CompanyScopeGuard.authorizeUnit(scope, query.unitId);
					return listOrders.execute(scope.companyId, query, scope.role, scope.userId);
				},
				{ query: ListOrdersQuery, response: AdminOrderListReturn },
			)
			.get(
				"/origin-metrics",
				async ({ getOriginMetrics, query, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "orders", "read");
					return getOriginMetrics.execute(
						scope.companyId,
						query,
						CompanyScopeGuard.scopedUnitIds(scope, query.unitId),
					);
				},
				{ query: GetOriginMetricsQuery, response: OriginMetricsReturn },
			)
			.post(
				"/close-day",
				async ({ closeOrdersDay, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "orders", "updateStatus");
					const result = await closeOrdersDay.execute(scope.companyId);
					orderEvents.publishCompany(scope.companyId!);
					return result;
				},
				{ response: CloseOrdersDayReturn },
			)
			.post(
				"/drafts",
				async ({ body, createOrderDraft, request, set }) => {
					const limit = consume(request, { keyPrefix: "order-draft", max: 20, windowMs: 10 * 60_000 });
					if (!limit.allowed) {
						set.status = 429;
						set.headers["retry-after"] = String(limit.retryAfterSeconds);
						return { error: "RATE_LIMITED" } as never;
					}
					return createOrderDraft.execute(body);
				},
				{
					body: CreateOrderDraftBody,
					response: { 200: OrderDraftReturn, 429: t.Object({ error: t.String() }) },
				},
			)
			.post(
				"/drafts/:draftId/claim",
				async ({ claimOrderDraft, params, request }) => {
					const { userId } = await AuthGuard.execute(request.headers);
					return claimOrderDraft.execute(userId, params.draftId);
				},
				{ params: t.Object({ draftId: t.String({ minLength: 1 }) }), response: ClaimOrderDraftReturn },
			)
			.post(
				"/",
				async ({ body, createOrder, request }) => {
					const { userId } = await AuthGuard.execute(request.headers);
					const order = await createOrder.execute(userId, body, {
						ip:
							request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
							request.headers.get("x-real-ip") ??
							undefined,
						userAgent: request.headers.get("user-agent") ?? undefined,
					});
					orderEvents.publish(order.companyId, order.unitId);
					return order;
				},
				{ body: CreateOrderBody, response: OrderReturn },
			)
			.get(
				"/mine",
				async ({ listCustomerOrders, query, request }) => {
					const { userId } = await AuthGuard.execute(request.headers);
					return listCustomerOrders.execute(userId, query.slug);
				},
				{ query: GetCustomerOrderQuery, response: CustomerOrderListReturn },
			)
			.get(
				"/:orderId/receipt",
				async ({ getOrderReceipt, params, request }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "orders", "print");
					return getOrderReceipt.execute(
						scope.companyId,
						params.orderId,
						CompanyScopeGuard.permittedUnitIds(scope),
					);
				},
				{
					params: t.Object({ orderId: t.String({ minLength: 1 }) }),
					response: OrderReceiptReturn,
				},
			)
			.get(
				"/:orderId/track",
				async ({ getCustomerOrder, params, query, request }) => {
					const { userId } = await AuthGuard.execute(request.headers);
					return getCustomerOrder.execute(userId, params.orderId, query.slug);
				},
				{
					params: t.Object({ orderId: t.String({ minLength: 1 }) }),
					query: GetCustomerOrderQuery,
					response: CustomerOrderTrackingReturn,
				},
			)
			.patch(
				"/:orderId/status",
				async ({ body, params, request, updateOrderStatus }) => {
					const scope = await CompanyScopeGuard.execute(request.headers);
					CompanyScopeGuard.authorize(scope, "orders", "updateStatus");
					const order = await updateOrderStatus.execute(
						scope.companyId,
						params.orderId,
						body,
						scope.role,
						scope.userId,
						CompanyScopeGuard.permittedUnitIds(scope),
					);
					orderEvents.publish(order.companyId, order.unitId);
					return order;
				},
				{ body: UpdateOrderStatusBody, response: OrderReturn },
			),
	);
