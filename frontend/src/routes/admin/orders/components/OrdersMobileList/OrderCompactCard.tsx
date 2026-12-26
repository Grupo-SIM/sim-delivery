import { useState } from "react";
import { useTranslation } from "react-i18next";
import { LuArrowRightLeft, LuBike, LuPencil, LuShoppingBag } from "react-icons/lu";
import { OrderSummaryModal } from "@/components/orders";
import { Button } from "@/components/ui/button";
import type { GetOrders200 } from "@/lib/api";
import { OrderReceiptButton } from "../OrderReceiptButton";
import { PhaseEstimateModal } from "../PhaseEstimateModal";
import { OrderStatusBadge } from "../OrderStatusBadge";
import { UpdateStatusModal } from "../UpdateStatusModal";
import { useUpdateEstimate } from "../use-update-estimate";

const TERMINAL_STATUSES = ["entregue", "retirado", "cancelado", "awaiting_payment", "falta_de_pagamento"];

interface OrderCompactCardProps {
	canPrint: boolean;
	order: GetOrders200[number];
	showStatus: boolean;
}

export function OrderCompactCard({ canPrint, order, showStatus }: OrderCompactCardProps) {
	const { t } = useTranslation();
	const [detailsOpen, setDetailsOpen] = useState(false);
	const [estimateOpen, setEstimateOpen] = useState(false);
	const [statusOpen, setStatusOpen] = useState(false);
	const { isPending: estimatePending, updateEstimate } = useUpdateEstimate(order);
	const canEditEstimate = order.status === "em_preparo";
	const initialEstimateMinutes = order.estimatedStatusCompletionAt
		? Math.max(1, Math.round((new Date(order.estimatedStatusCompletionAt).getTime() - Date.now()) / 60_000))
		: 15;
	const DeliveryIcon = order.deliveryMethod === "delivery" ? LuBike : LuShoppingBag;
	const canChangeStatus = !TERMINAL_STATUSES.includes(order.status);
	const itemCount = order.items.reduce((total, item) => total + Number(item.quantity), 0);

	return (
		<article className="flex items-center gap-2 rounded-md border border-border bg-card p-2 shadow-sm">
			<button
				aria-label={t("admin.customers.orders.view")}
				className="min-w-0 flex-1 cursor-pointer text-left"
				onClick={() => setDetailsOpen(true)}
				type="button"
			>
				<p className="truncate font-semibold text-sm">
					<span className="text-primary">#{order.displayNumber}</span> {order.customerName || t("customer")}
				</p>
				<p className="text-muted-foreground text-xs">{t("admin.orders.deliveryCode", { code: order.deliveryCode })}</p>
				<p className="mt-0.5 flex items-center gap-1.5 text-muted-foreground text-xs">
					<DeliveryIcon aria-hidden className="size-3.5 shrink-0" />
					<span className="truncate">
						{t(`store.checkout.order.${order.deliveryMethod}`, { defaultValue: order.deliveryMethod })} ·{" "}
						{t("admin.orders.items", { count: itemCount })}
					</span>
				</p>
				{showStatus && (
					<div className="mt-1">
						<OrderStatusBadge status={order.status} />
					</div>
				)}
			</button>
			<div className="flex shrink-0 items-center gap-1">
				<Button
					aria-label={t("admin.customers.orders.view")}
					onClick={() => setDetailsOpen(true)}
					size="icon"
					type="button"
					variant="outline"
				>
					<LuPencil aria-hidden className="size-4" />
				</Button>
				{canChangeStatus && (
					<Button
						aria-label={t("admin.orders.updateStatus.action")}
						onClick={() => setStatusOpen(true)}
						size="icon"
						type="button"
						variant="outline"
					>
						<LuArrowRightLeft aria-hidden className="size-4" />
					</Button>
				)}
				{canPrint && <OrderReceiptButton orderId={order.id} />}
			</div>
			<OrderSummaryModal
				onClose={() => setDetailsOpen(false)}
				onEditEstimate={canEditEstimate ? () => setEstimateOpen(true) : undefined}
				order={detailsOpen ? order : null}
				view="orders"
			/>
			<PhaseEstimateModal
				initialMinutes={initialEstimateMinutes}
				isOpen={estimateOpen}
				isPending={estimatePending}
				key={estimateOpen ? `${order.id}:${order.status}` : "closed"}
				onClose={() => setEstimateOpen(false)}
				onConfirm={updateEstimate}
				orderId={order.id}
				unitId={order.unitId}
				status="em_preparo"
			/>
			<UpdateStatusModal
				currentStatus={order.status}
				deliveryMethod={order.deliveryMethod}
				isOpen={statusOpen}
				onClose={() => setStatusOpen(false)}
				orderId={order.id}
				unitId={order.unitId}
				orderTotal={Number(order.total)}
				paymentStatus={order.payment?.status ?? null}
				refundedCents={Number(order.refundedCents)}
			/>
		</article>
	);
}
