import { DndContext, type DragEndEvent, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { LuCircleAlert } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/input";
import { Label, RequiredMark } from "@/components/ui/label";
import { Modal } from "@/components/ui/Modal";
import { ModalFooter } from "@/components/ui/ModalFooter";
import { ScrollArea } from "@/components/ui/ScrollArea";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import { closeActiveModalHistory } from "@/hooks/use-modal-history";
import {
	type GetOrders200,
	getOrdersQueryKey,
	type PatchOrdersByOrderIdStatusMutationRequestStatusEnumKey,
	usePatchOrdersByOrderIdStatus,
} from "@/lib/api";
import { showAlert, showToast } from "@/stores";
import { AssignCourierModal } from "./AssignCourierModal";
import { FinalizeOrderModal } from "./FinalizeOrderModal";
import { KanbanColumnDropZone } from "./KanbanColumnDropZone";
import { OrderKanbanCard } from "./OrderKanbanCard";
import { OrderStatusBadge } from "./OrderStatusBadge";
import { OrdersMobileList } from "./OrdersMobileList";
import { PhaseEstimateModal } from "./PhaseEstimateModal";
import { unitHasCouriers } from "./unit-has-couriers";
import { useStatusErrorMessage } from "./use-status-error-message";

const KANBAN_STATUSES = [
	"awaiting_payment",
	"recebido",
	"em_preparo",
	"pronto",
	"saiu_para_entrega",
	"problema",
	"entregue",
	"retirado",
	"cancelado",
	"falta_de_pagamento",
] as const;

const FINALIZED_STATUSES = ["entregue", "retirado", "cancelado", "falta_de_pagamento"] as const;

type KanbanStatus = (typeof KANBAN_STATUSES)[number];
type FinalizedStatus = (typeof FINALIZED_STATUSES)[number];
type EstimableStatus = "em_preparo";
type KanbanColumn =
	| { kind: "status"; orders: GetOrders200; status: KanbanStatus }
	| { kind: "finalized"; orders: GetOrders200; status: "finalizado" };

const MOVABLE_STATUSES: readonly PatchOrdersByOrderIdStatusMutationRequestStatusEnumKey[] = [
	"recebido",
	"em_preparo",
	"pronto",
	"saiu_para_entrega",
	"problema",
	"entregue",
	"retirado",
	"cancelado",
];

function isMovableStatus(
	status: KanbanStatus,
): status is PatchOrdersByOrderIdStatusMutationRequestStatusEnumKey {
	return MOVABLE_STATUSES.includes(status as PatchOrdersByOrderIdStatusMutationRequestStatusEnumKey);
}

function isFinalizedStatus(status: KanbanStatus): status is FinalizedStatus {
	return FINALIZED_STATUSES.includes(status as FinalizedStatus);
}

interface OrdersKanbanProps {
	orders: GetOrders200;
	role: string | null;
	statuses: readonly KanbanStatus[];
}

function byMostRecentUpdate(orders: GetOrders200): GetOrders200 {
	return [...orders].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

export function OrdersKanban({ orders, role, statuses }: OrdersKanbanProps) {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const patchStatus = usePatchOrdersByOrderIdStatus();
	const statusErrorMessage = useStatusErrorMessage();
	const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
	const [finalizeOrder, setFinalizeOrder] = useState<GetOrders200[number] | null>(null);
	const [problemOrderId, setProblemOrderId] = useState<string | null>(null);
	const [phaseEstimate, setPhaseEstimate] = useState<{
		orderId: string;
		status: EstimableStatus;
	} | null>(null);
	const [courierOrderId, setCourierOrderId] = useState<string | null>(null);
	const [problemReason, setProblemReason] = useDebouncedInput("", () => undefined);
	const columns = useMemo<KanbanColumn[]>(() => {
		const regularColumns = statuses
			.filter(status => !isFinalizedStatus(status) && status !== "problema")
			.map(status => ({
				kind: "status" as const,
				orders: byMostRecentUpdate(orders.filter(order => order.status === status)),
				status,
			}));
		const problemColumns = statuses.includes("problema")
			? [
					{
						kind: "status" as const,
						orders: byMostRecentUpdate(orders.filter(order => order.status === "problema")),
						status: "problema" as const,
					},
				]
			: [];
		const canShowFinalized = statuses.some(isFinalizedStatus);
		if (!canShowFinalized) return [...regularColumns, ...problemColumns];

		return [
			...regularColumns,
			{
				kind: "finalized" as const,
				orders: byMostRecentUpdate(
					orders.filter(order => FINALIZED_STATUSES.includes(order.status as FinalizedStatus)),
				),
				status: "finalizado" as const,
			},
			...problemColumns,
		];
	}, [orders, statuses]);

	function handleDragEnd({ active, over }: DragEndEvent) {
		if (!over) return;
		const column = columns.find(candidate => candidate.status === over.id);
		if (!column) return;
		moveOrder(String(active.id), column.kind === "finalized" ? "entregue" : column.status);
	}

	function showStatusAlert(message: string) {
		void showAlert(
			message,
			t("admin.orders.updateStatus.blockedTitle", { defaultValue: "Status não alterado" }),
		);
	}

	function getMoveBlockReason(order: GetOrders200[number], status: KanbanStatus) {
		if (order.status === status) return null;
		if (!isMovableStatus(status)) {
			return t("admin.orders.updateStatus.errors.cannotReturnToPayment", {
				defaultValue:
					"Não é possível voltar um pedido para Aguardando pagamento pelo kanban. Esse status é controlado pelo pagamento.",
			});
		}
		if (order.status === "cancelado" && order.payment?.status === "refunded")
			return t("admin.orders.updateStatus.errors.ORDER_REFUNDED");
		if (order.deliveryMethod === "pickup" && status === "saiu_para_entrega") {
			return t("admin.orders.updateStatus.errors.pickupCannotLeaveForDelivery", {
				defaultValue: "Pedido para retirada não pode ser enviado para entrega.",
			});
		}
		if (status === "problema") return null;
		if (status === "cancelado") return null;

		return null;
	}

	function moveOrder(orderId: string, status: KanbanStatus) {
		const order = orders.find(candidate => candidate.id === orderId);
		if (!order) return;
		if (order.status === status) return;
		if (isFinalizedStatus(order.status as KanbanStatus) && isFinalizedStatus(status)) return;
		const blockReason = getMoveBlockReason(order, status);
		if (blockReason) {
			showStatusAlert(blockReason);
			return;
		}
		if (!isMovableStatus(status)) return;
		if (status === "problema") {
			setProblemOrderId(orderId);
			return;
		}
		if (isFinalizedStatus(status)) {
			setFinalizeOrder(order);
			return;
		}
		if (status === "em_preparo") {
			setPhaseEstimate({ orderId, status });
			return;
		}

		if (status === "saiu_para_entrega" && order.deliveryMethod === "delivery") {
			void unitHasCouriers(queryClient, order.unitId).then(hasCouriers => {
				if (hasCouriers) setCourierOrderId(orderId);
				else updateOrderStatus(orderId, status);
			});
			return;
		}

		updateOrderStatus(orderId, status);
	}

	function updateOrderStatus(
		orderId: string,
		status: PatchOrdersByOrderIdStatusMutationRequestStatusEnumKey,
		estimatedMinutes?: number,
		closeEstimateModal = false,
		preparedById?: string,
	) {
		patchStatus.mutate(
			{ data: { estimatedMinutes, preparedById, status }, orderId },
			{
				onError: error =>
					void showAlert(
						statusErrorMessage(error),
						t("admin.orders.updateStatus.errorTitle", { defaultValue: "Falha ao atualizar" }),
					),
				onSuccess: () => {
					void queryClient.invalidateQueries({ queryKey: getOrdersQueryKey() });
					if (closeEstimateModal) {
						showToast(
							estimatedMinutes === undefined
								? "Status atualizado sem estimativa."
								: "Status atualizado com estimativa da fase.",
							"positive",
						);
						closeActiveModalHistory();
					}
				},
			},
		);
	}

	function confirmProblem() {
		if (!problemOrderId || !problemReason.trim()) return;
		patchStatus.mutate(
			{ data: { problemReason: problemReason.trim(), status: "problema" }, orderId: problemOrderId },
			{
				onError: () =>
					void showAlert(
						"Não foi possível registrar a pendência agora. Atualize a página e tente novamente.",
						"Falha ao registrar pendência",
					),
				onSuccess: () => {
					void queryClient.invalidateQueries({ queryKey: getOrdersQueryKey() });
					showToast("Pendência registrada no pedido.", "positive");
					setProblemReason("");
					closeActiveModalHistory();
				},
			},
		);
	}

	if (orders.length === 0) {
		return <EmptyState title={t("admin.orders.empty")} />;
	}

	return (
		<>
			<div className="flex shrink-0 flex-col md:hidden">
				<OrdersMobileList
					canPrint={["superAdmin", "owner", "unitOwner", "manager", "attendant", "kitchen"].includes(
						role ?? "",
					)}
					columns={columns}
					finalizedStatuses={FINALIZED_STATUSES}
				/>
			</div>
			<DndContext onDragEnd={handleDragEnd} sensors={sensors}>
				<ScrollArea className="hidden min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain pb-3 md:block">
					<div
						className="grid min-h-full gap-3"
						style={{
							gridTemplateColumns: `repeat(${columns.length}, minmax(19rem, 1fr))`,
							minWidth: `${columns.length * 19}rem`,
						}}
					>
						{columns.map(column => {
							const finalizedCounts =
								column.kind === "finalized"
									? FINALIZED_STATUSES.map(status => ({
											count: column.orders.filter(order => order.status === status).length,
											status,
										}))
									: [];
							return (
								<KanbanColumnDropZone key={column.status} status={column.status}>
									<header className="relative z-20 flex items-center justify-between gap-2 px-4 py-3">
										{column.kind === "finalized" ? (
											<div className="min-w-0">
												<p className="font-semibold text-foreground text-sm">
													{t("admin.orders.kanban.finalized")}
												</p>
												<p className="text-muted-foreground text-xs">
													{finalizedCounts
														.filter(({ count }) => count > 0)
														.map(({ count, status }) => `${t(`admin.orders.status.${status}`)}: ${count}`)
														.join(" · ") || t("admin.orders.kanban.emptyColumn")}
												</p>
											</div>
										) : (
											<div className="min-w-0">
												<OrderStatusBadge showHelp status={column.status} />
											</div>
										)}
										<span className="shrink-0 rounded-md bg-background px-2 py-1 font-semibold text-foreground text-sm shadow-sm">
											{column.orders.length}
										</span>
									</header>
									<div className="space-y-3 px-3 pb-3">
										{column.orders.length === 0 ? (
											<p className="rounded-md border border-border border-dashed px-2 py-8 text-center text-muted-foreground text-xs">
												{t("admin.orders.kanban.emptyColumn")}
											</p>
										) : (
											column.orders.map(order => (
												<OrderKanbanCard
													canDrag
													canManageCourierAssignment={role !== "kitchen" && role !== "courier"}
													canManageKitchenAssignment={role !== "courier"}
													canPrint={[
														"superAdmin",
														"owner",
														"unitOwner",
														"manager",
														"attendant",
														"kitchen",
													].includes(role ?? "")}
													key={order.id}
													order={order}
													showStatus={column.kind === "finalized"}
												/>
											))
										)}
									</div>
								</KanbanColumnDropZone>
							);
						})}
					</div>
				</ScrollArea>
			</DndContext>
			<Modal
				isOpen={problemOrderId !== null}
				maxWidth="520px"
				onClose={() => {
					setProblemOrderId(null);
					setProblemReason("");
				}}
				title={
					<span className="flex items-center gap-3">
						<span className="grid size-10 shrink-0 place-items-center rounded-xl bg-destructive/10 text-destructive">
							<LuCircleAlert className="size-5" />
						</span>
						<span>Registrar pendência</span>
					</span>
				}
				urlKey="order-problem-create"
				urlState={problemOrderId ?? undefined}
			>
				<div className="space-y-6">
					<p className="text-muted-foreground text-sm leading-6">
						Descreva o ocorrido para orientar a equipe no próximo atendimento deste pedido.
					</p>
					<Label>
						<span>
							O que aconteceu <RequiredMark />
						</span>
						<Input
							autoComplete="off"
							name="problemReason"
							onChange={event => setProblemReason(event.currentTarget.value)}
							placeholder="Ex.: Item faltante será enviado novamente."
							type="text"
							value={problemReason}
						/>
					</Label>
					<ModalFooter>
						<Button onClick={() => closeActiveModalHistory()} type="button" variant="outline">
							Descartar
						</Button>
						<Button
							disabled={!problemReason.trim() || patchStatus.isPending}
							onClick={confirmProblem}
							type="button"
						>
							Salvar pendência
						</Button>
					</ModalFooter>
				</div>
			</Modal>
			<PhaseEstimateModal
				isOpen={phaseEstimate !== null}
				isPending={patchStatus.isPending}
				key={phaseEstimate ? `${phaseEstimate.orderId}:${phaseEstimate.status}` : "closed"}
				onClose={() => setPhaseEstimate(null)}
				onConfirm={(minutes, preparedById) => {
					if (phaseEstimate)
						updateOrderStatus(phaseEstimate.orderId, phaseEstimate.status, minutes, true, preparedById);
				}}
				orderId={phaseEstimate?.orderId}
				showKitchenSelect
				status={phaseEstimate?.status ?? "em_preparo"}
				unitId={orders.find(order => order.id === phaseEstimate?.orderId)?.unitId}
			/>
			<AssignCourierModal
				currentCourierId={orders.find(order => order.id === courierOrderId)?.delivery?.courierId}
				isOpen={courierOrderId !== null}
				onAssigned={() => {
					if (courierOrderId) updateOrderStatus(courierOrderId, "saiu_para_entrega");
					setCourierOrderId(null);
				}}
				onClose={() => setCourierOrderId(null)}
				onSkip={() => {
					if (courierOrderId) updateOrderStatus(courierOrderId, "saiu_para_entrega");
				}}
				orderId={courierOrderId ?? ""}
				unitId={orders.find(order => order.id === courierOrderId)?.unitId}
			/>
			<FinalizeOrderModal
				deliveryMethod={finalizeOrder?.deliveryMethod ?? "delivery"}
				isOpen={finalizeOrder !== null}
				isPending={patchStatus.isPending}
				onClose={() => setFinalizeOrder(null)}
				onConfirm={(status, cancelReason) => {
					if (!finalizeOrder) return;
					patchStatus.mutate(
						{ data: { cancelReason, status }, orderId: finalizeOrder.id },
						{
							onError: error =>
								void showAlert(
									statusErrorMessage(error),
									t("admin.orders.updateStatus.errorTitle", { defaultValue: "Falha ao atualizar" }),
								),
							onSuccess: data => {
								void queryClient.invalidateQueries({ queryKey: getOrdersQueryKey() });
								showToast(t("admin.orders.kanban.finalize.success"), "positive");
								if (data.refundPending)
									closeActiveModalHistory(
										() =>
											void showAlert(
												t("admin.orders.updateStatus.refundPending"),
												t("admin.orders.updateStatus.title"),
											),
									);
								else closeActiveModalHistory();
							},
						},
					);
				}}
				orderId={finalizeOrder?.id}
			/>
		</>
	);
}
