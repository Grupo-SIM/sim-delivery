import { useDraggable } from "@dnd-kit/core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { LuArrowRightLeft, LuBike, LuChefHat, LuCircleAlert, LuShoppingBag } from "react-icons/lu";
import { OrderSummaryModal } from "@/components/orders";
import { Button } from "@/components/ui/button";
import type { GetOrders200 } from "@/lib/api";
import { AssignCourierModal } from "./AssignCourierModal";
import { AssignKitchenModal } from "./AssignKitchenModal";
import { OrderReceiptButton } from "./OrderReceiptButton";
import { OrderStatusBadge } from "./OrderStatusBadge";
import { PhaseEstimateModal } from "./PhaseEstimateModal";
import { RefundModal } from "./RefundModal";
import { UpdateStatusModal } from "./UpdateStatusModal";
import { useUpdateEstimate } from "./use-update-estimate";

const TERMINAL_STATUSES = ["entregue", "retirado", "cancelado", "awaiting_payment", "falta_de_pagamento"];

interface OrderKanbanCardProps {
	canManageCourierAssignment: boolean;
	canManageKitchenAssignment: boolean;
	canPrint: boolean;
	canDrag: boolean;
	order: GetOrders200[number];
	showStatus?: boolean;
}

export function OrderKanbanCard({
	canDrag,
	canManageCourierAssignment,
	canManageKitchenAssignment,
	canPrint,
	order,
	showStatus = false,
}: OrderKanbanCardProps) {
	const { t } = useTranslation();
	const { attributes, isDragging, listeners, setNodeRef, transform } = useDraggable({
		disabled: !canDrag,
		id: order.id,
	});
	const [assignOpen, setAssignOpen] = useState(false);
	const [assignKitchenOpen, setAssignKitchenOpen] = useState(false);
	const [detailsOpen, setDetailsOpen] = useState(false);
	const [estimateOpen, setEstimateOpen] = useState(false);
	const [statusOpen, setStatusOpen] = useState(false);
	const [refundOpen, setRefundOpen] = useState(false);
	const canChangeStatus = !TERMINAL_STATUSES.includes(order.status);

	const DeliveryIcon = order.deliveryMethod === "delivery" ? LuBike : LuShoppingBag;
	const isDeliveryOrder = order.deliveryMethod === "delivery";
	const canAssignCourier = order.status === "pronto" && isDeliveryOrder;
	const canAssignKitchen = order.status === "recebido" || order.status === "em_preparo";

	const visibleItems = order.items.slice(0, 2);
	const remainingItems = order.items.length - visibleItems.length;
	const phaseDeadline = order.estimatedStatusCompletionAt
		? new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" }).format(
				new Date(order.estimatedStatusCompletionAt),
			)
		: null;
	const canEditEstimate = order.status === "em_preparo";
	const { isPending: estimatePending, updateEstimate } = useUpdateEstimate(order);
	const problemReason = order.status === "problema" ? order.problemReason : null;
	const initialEstimateMinutes = order.estimatedStatusCompletionAt
		? Math.max(1, Math.round((new Date(order.estimatedStatusCompletionAt).getTime() - Date.now()) / 60_000))
		: 15;

	return (
		<>
			<article
				className={`relative touch-none rounded-md border border-border bg-card p-4 shadow-sm transition hover:border-primary/40 hover:shadow-md ${
					canPrint || canChangeStatus ? "pb-16" : ""
				} ${canDrag ? "cursor-grab active:cursor-grabbing" : "cursor-default"}`}
				ref={setNodeRef}
				style={{
					opacity: isDragging ? 0.5 : undefined,
					transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
					zIndex: isDragging ? 50 : undefined,
				}}
				{...attributes}
				{...listeners}
			>
				<button
					aria-label={t("admin.customers.orders.view")}
					className="block w-full cursor-pointer text-left"
					onClick={() => setDetailsOpen(true)}
					type="button"
				>
					<div className="flex items-start justify-between gap-3">
						<div className="min-w-0">
							<p className="truncate font-semibold text-base">{order.customerName || t("customer")}</p>
							<p className="mt-1 font-semibold text-primary text-sm">#{order.displayNumber}</p>
							<p className="text-muted-foreground text-xs">
								{t("admin.orders.deliveryCode", { code: order.deliveryCode })}
							</p>
							<p className="mt-1 truncate text-muted-foreground text-sm">{order.unitName}</p>
						</div>
						{showStatus && <OrderStatusBadge status={order.status} />}
					</div>

					<div className="mt-4 grid gap-2 text-sm">
						<div className="flex items-center justify-between gap-3 text-muted-foreground">
							<div className="flex min-w-0 items-center gap-2">
								<DeliveryIcon className="size-4 shrink-0" />
								<span>
									{t(`store.checkout.order.${order.deliveryMethod}`, { defaultValue: order.deliveryMethod })}
								</span>
							</div>
							{phaseDeadline && <span className="shrink-0">Prazo {phaseDeadline}</span>}
						</div>
						<ul className="space-y-1 text-foreground text-sm">
							{visibleItems.map(item => (
								<li className="flex justify-between gap-3" key={item.id}>
									<span className="min-w-0 break-words">{item.productName}</span>
									<span className="shrink-0 text-muted-foreground">{Number(item.quantity)}×</span>
								</li>
							))}
							{remainingItems > 0 && (
								<li className="text-muted-foreground text-xs">
									+{t("admin.orders.items", { count: remainingItems })}
								</li>
							)}
						</ul>
					</div>
					{problemReason && (
						<div className="mt-4 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-left text-sm">
							<p className="flex items-center gap-1.5 font-semibold text-destructive">
								<LuCircleAlert aria-hidden className="size-4 shrink-0" />
								{t("admin.orders.problemReason")}
							</p>
							<p className="mt-1 break-words text-foreground leading-5">{problemReason}</p>
						</div>
					)}
				</button>

				{(canManageKitchenAssignment || canManageCourierAssignment) &&
					(canAssignCourier || canAssignKitchen) && (
						<div className="mt-4 flex flex-wrap gap-2 border-border border-t pt-3">
							{canManageKitchenAssignment && canAssignKitchen && (
								<Button onClick={() => setAssignKitchenOpen(true)} size="sm" type="button" variant="outline">
									<LuChefHat aria-hidden className="size-4" />
									<span className="max-w-32 truncate">
										{order.preparedBy?.name ?? t("admin.orders.assignment.assign")}
									</span>
								</Button>
							)}
							{canManageCourierAssignment && canAssignCourier && (
								<Button onClick={() => setAssignOpen(true)} size="sm" type="button" variant="outline">
									<LuBike aria-hidden className="size-4" />
									<span className="max-w-32 truncate">
										{order.delivery?.courierName ?? t("admin.orders.assignment.assign")}
									</span>
								</Button>
							)}
						</div>
					)}
				{(canPrint || canChangeStatus || order.refundPending) && (
					<div className="absolute right-4 bottom-4 flex items-center gap-1">
						{order.refundPending && (
							<Button
								onClick={() => setRefundOpen(true)}
								onPointerDown={event => event.stopPropagation()}
								size="sm"
								type="button"
								variant="outline"
							>
								{t("admin.orders.refund.action")}
							</Button>
						)}
						{canChangeStatus && (
							<Button
								aria-label={t("admin.orders.updateStatus.action")}
								onClick={() => setStatusOpen(true)}
								onPointerDown={event => event.stopPropagation()}
								size="icon"
								type="button"
								variant="outline"
							>
								<LuArrowRightLeft aria-hidden className="size-4" />
							</Button>
						)}
						{canPrint && <OrderReceiptButton orderId={order.id} />}
					</div>
				)}
			</article>

			{/* Portals still bubble React events: inside the article, dragging in a modal would start a card drag and clear the text selection. */}
			<AssignCourierModal
				currentCourierId={order.delivery?.courierId}
				isOpen={assignOpen}
				onClose={() => setAssignOpen(false)}
				orderId={order.id}
				unitId={order.unitId}
			/>
			<AssignKitchenModal
				currentAssigneeId={order.preparedBy?.id ?? null}
				currentAssigneeName={order.preparedBy?.name ?? null}
				isOpen={assignKitchenOpen}
				onClose={() => setAssignKitchenOpen(false)}
				orderId={order.id}
				status={order.status as "recebido" | "em_preparo"}
				unitId={order.unitId}
			/>
			<OrderSummaryModal
				onClose={() => setDetailsOpen(false)}
				onEditEstimate={canEditEstimate ? () => setEstimateOpen(true) : undefined}
				order={detailsOpen ? order : null}
				view="orders"
			/>
			<RefundModal
				isOpen={refundOpen}
				onClose={() => setRefundOpen(false)}
				orderId={order.id}
				orderTotal={Number(order.total)}
				refundedCents={Number(order.refundedCents)}
			/>
			<UpdateStatusModal
				canRestoreStock={Boolean(order.canRestoreStock)}
				currentStatus={order.status}
				deliveryMethod={order.deliveryMethod}
				isOpen={statusOpen}
				onClose={() => setStatusOpen(false)}
				orderId={order.id}
				orderTotal={Number(order.total)}
				paymentStatus={order.payment?.status ?? null}
				refundedCents={Number(order.refundedCents)}
				unitId={order.unitId}
			/>
			<PhaseEstimateModal
				initialMinutes={initialEstimateMinutes}
				isOpen={estimateOpen}
				isPending={estimatePending}
				key={estimateOpen ? `${order.id}:${order.status}` : "closed"}
				onClose={() => setEstimateOpen(false)}
				onConfirm={updateEstimate}
				orderId={order.id}
				status="em_preparo"
				unitId={order.unitId}
			/>
		</>
	);
}
