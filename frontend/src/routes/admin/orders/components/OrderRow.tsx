import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { GetOrders200 } from "@/lib/api";
import { AssignCourierModal } from "./AssignCourierModal";
import { RefundModal } from "./RefundModal";
import { UpdateStatusModal } from "./UpdateStatusModal";

const TERMINAL = new Set(["entregue", "retirado", "cancelado"]);

interface OrderRowProps {
	order: GetOrders200[number];
}

export function OrderRow({ order }: OrderRowProps) {
	const { t } = useTranslation();
	const [modalOpen, setModalOpen] = useState(false);
	const [assignOpen, setAssignOpen] = useState(false);
	const [refundOpen, setRefundOpen] = useState(false);

	const date = new Date(order.createdAt).toLocaleString("pt-BR", {
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		month: "2-digit",
	});

	const totalBRL = (Number(order.total) / 100).toLocaleString("pt-BR", {
		currency: "BRL",
		style: "currency",
	});

	const isTerminal = TERMINAL.has(order.status);
	const canAssign = order.status === "pronto" && order.deliveryMethod === "delivery" && !order.delivery;

	return (
		<>
			<tr className="border-border/60 border-b last:border-0">
				<td className="px-4 py-3 text-muted-foreground text-sm">{date}</td>
				<td className="px-4 py-3 font-medium">{order.customerName || t("customer")}</td>
				<td className="px-4 py-3 text-muted-foreground text-sm">{order.unitName}</td>
				<td className="px-4 py-3 text-sm">
					<span className="rounded-full bg-muted px-2 py-0.5 font-medium text-xs">
						{t(`admin.orders.status.${order.status}`, { defaultValue: order.status })}
					</span>
				</td>
				<td className="px-4 py-3 text-muted-foreground text-sm">
					{t("admin.orders.columns.method") === "Method" ? order.deliveryMethod : order.deliveryMethod}
					{" · "}
					{t("admin.orders.items", { count: order.items.length })}
				</td>
				<td className="px-4 py-3 font-medium text-sm">{totalBRL}</td>
				<td className="flex justify-end gap-2 px-4 py-3 text-right">
					{canAssign && (
						<Button onClick={() => setAssignOpen(true)} size="sm" type="button" variant="outline">
							{t("admin.deliveries.assign.action")}
						</Button>
					)}
					{order.refundPending && (
						<Button onClick={() => setRefundOpen(true)} size="sm" type="button" variant="outline">
							{t("admin.orders.refund.action")}
						</Button>
					)}
					{!isTerminal && (
						<Button onClick={() => setModalOpen(true)} size="sm" type="button" variant="outline">
							{t("admin.orders.updateStatus.action")}
						</Button>
					)}
				</td>
			</tr>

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
				isOpen={modalOpen}
				onClose={() => setModalOpen(false)}
				orderId={order.id}
				orderTotal={Number(order.total)}
				paymentStatus={order.payment?.status ?? null}
				refundedCents={Number(order.refundedCents)}
				unitId={order.unitId}
			/>

			<AssignCourierModal
				isOpen={assignOpen}
				onClose={() => setAssignOpen(false)}
				orderId={order.id}
				unitId={order.unitId}
			/>
		</>
	);
}
