import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { NumericFormat } from "react-number-format";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/Checkbox";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { Input } from "@/components/ui/input";
import { RequiredMark } from "@/components/ui/label";
import { Modal } from "@/components/ui/Modal";
import { ModalFooter } from "@/components/ui/ModalFooter";
import { TextField } from "@/components/ui/TextField";
import { useCompanyLoyaltyEnabled } from "@/hooks/use-company-loyalty";
import { closeActiveModalHistory } from "@/hooks/use-modal-history";
import { getOrdersQueryKey, type RefundMethodEnumKey, usePatchOrdersByOrderIdStatus } from "@/lib/api";
import { showAlert } from "@/stores";
import { AssignCourierModal } from "./AssignCourierModal";
import { OrderStatusBadge } from "./OrderStatusBadge";
import { unitHasCouriers } from "./unit-has-couriers";
import { useStatusErrorMessage } from "./use-status-error-message";

type NextStatus =
	| "recebido"
	| "em_preparo"
	| "pronto"
	| "saiu_para_entrega"
	| "problema"
	| "entregue"
	| "retirado"
	| "cancelado";

const MANUAL_STATUSES: NextStatus[] = [
	"recebido",
	"em_preparo",
	"pronto",
	"saiu_para_entrega",
	"problema",
	"entregue",
	"retirado",
	"cancelado",
];

const REFUND_METHODS: RefundMethodEnumKey[] = ["gateway", "manual", "cashback"];

interface UpdateStatusModalProps {
	canRestoreStock: boolean;
	currentStatus: string;
	deliveryMethod: string;
	isOpen: boolean;
	onClose: () => void;
	orderId: string;
	orderTotal: number;
	paymentStatus: string | null;
	refundedCents: number;
	/** Unit of the order; only its staff can be picked. */
	unitId: string | undefined;
}

export function UpdateStatusModal({
	canRestoreStock,
	currentStatus,
	deliveryMethod,
	isOpen,
	onClose,
	orderId,
	orderTotal,
	paymentStatus,
	refundedCents,
	unitId,
}: UpdateStatusModalProps) {
	const { t } = useTranslation();
	const loyaltyEnabled = useCompanyLoyaltyEnabled();
	const queryClient = useQueryClient();
	const patch = usePatchOrdersByOrderIdStatus();
	const statusErrorMessage = useStatusErrorMessage();
	const refundableCents = orderTotal - refundedCents;

	const [selected, setSelected] = useState<NextStatus | null>(null);
	const [courierOpen, setCourierOpen] = useState(false);
	const [cancelReason, setCancelReason] = useState("");
	const [problemReason, setProblemReason] = useState("");
	const [refundMethod, setRefundMethod] = useState<RefundMethodEnumKey>("gateway");
	/** Null until edited: the backend then refunds everything left. */
	const [refundAmount, setRefundAmount] = useState<number | null>(null);
	const [restoreStock, setRestoreStock] = useState(false);
	const afterPreparation = !["awaiting_payment", "recebido", "cancelado", "falta_de_pagamento"].includes(
		currentStatus,
	);

	const nexts = MANUAL_STATUSES.filter(
		status => status !== currentStatus && !(deliveryMethod === "pickup" && status === "saiu_para_entrega"),
	);
	const hasOptions = nexts.length > 0;
	const canRefund = paymentStatus === "confirmed" || paymentStatus === "partially_refunded";

	function handleClose() {
		setSelected(null);
		setCancelReason("");
		setProblemReason("");
		setRefundMethod("gateway");
		setRefundAmount(null);
		setRestoreStock(false);
		onClose();
	}

	async function submit(force = false) {
		if (!selected) return;
		if (!force && selected === "saiu_para_entrega" && deliveryMethod === "delivery") {
			if (await unitHasCouriers(queryClient, unitId)) {
				setCourierOpen(true);
				return;
			}
		}

		patch.mutate(
			{
				data: {
					cancelReason: selected === "cancelado" ? cancelReason : undefined,
					problemReason: selected === "problema" ? problemReason : undefined,
					refund:
						selected === "cancelado" && canRefund && (refundMethod !== "gateway" || refundAmount !== null)
							? {
									amount: refundAmount ?? undefined,
									method: refundMethod,
									reason: cancelReason.trim().slice(0, 240),
								}
							: undefined,
					restoreStock: selected === "cancelado" && restoreStock ? true : undefined,
					status: selected,
				},
				orderId,
			},
			{
				onError: error =>
					void showAlert(
						statusErrorMessage(error),
						t("admin.orders.updateStatus.errorTitle", { defaultValue: "Falha ao atualizar" }),
					),
				onSuccess: data => {
					queryClient.invalidateQueries({ queryKey: getOrdersQueryKey() });
					if (data.refundPending)
						closeActiveModalHistory(
							() =>
								void showAlert(
									t("admin.orders.updateStatus.refundPending"),
									t("admin.orders.updateStatus.title"),
								),
						);
					else handleClose();
				},
			},
		);
	}

	return (
		<>
			<Modal
				isOpen={isOpen}
				maxWidth="520px"
				onClose={handleClose}
				title={t("admin.orders.updateStatus.title")}
				urlKey="order-status-update"
			>
				<div className="space-y-5">
					<div className="rounded-lg border border-border bg-muted/35 p-4">
						<p className="font-medium text-muted-foreground text-sm">
							{t("admin.orders.updateStatus.current", { defaultValue: "Status atual" })}
						</p>
						<div className="mt-2 flex items-center justify-between gap-3">
							<OrderStatusBadge status={currentStatus} />
							<span className="text-muted-foreground text-xs">
								{deliveryMethod === "delivery"
									? t("admin.orders.updateStatus.deliveryOrder", { defaultValue: "Pedido delivery" })
									: t("admin.orders.updateStatus.pickupOrder", { defaultValue: "Pedido retirada" })}
							</span>
						</div>
					</div>

					<div>
						<p className="font-semibold text-foreground text-sm">
							{t("admin.orders.updateStatus.chooseNext", { defaultValue: "Escolha para onde mover" })}
						</p>
						<p className="mt-1 text-muted-foreground text-sm leading-5">
							{t("admin.orders.updateStatus.help", {
								defaultValue:
									"Você pode mover o pedido para qualquer etapa. Retornos não notificam o cliente.",
							})}
						</p>
					</div>

					{hasOptions ? (
						<div className="grid gap-2 sm:grid-cols-2">
							{nexts.map(s => (
								<Button
									className="justify-start"
									key={s}
									onClick={() => setSelected(s)}
									type="button"
									variant={selected === s ? "default" : "outline"}
								>
									{t(`admin.orders.updateStatus.next.${s}`, { defaultValue: s })}
								</Button>
							))}
						</div>
					) : (
						<div className="rounded-lg border border-warning/30 bg-warning/10 px-4 py-3 text-foreground text-sm leading-5">
							{currentStatus === "awaiting_payment"
								? t("admin.orders.updateStatus.noOptions.awaitingPayment", {
										defaultValue:
											"Este pedido ainda depende da confirmação de pagamento. Assim que o pagamento for confirmado, ele passa para Recebido e poderá seguir no kanban.",
									})
								: t("admin.orders.updateStatus.noOptions.default", {
										defaultValue: "Não há uma alteração manual disponível para este status.",
									})}
						</div>
					)}

					{selected === "cancelado" && (
						<div className="space-y-4">
							<TextField
								label={t("admin.orders.updateStatus.cancelReason")}
								onValueChange={setCancelReason}
								placeholder={t("admin.orders.updateStatus.cancelReasonPlaceholder")}
								value={cancelReason}
							/>

							{canRefund && (
								<div className="space-y-3 rounded-lg border border-border p-4">
									<p className="text-muted-foreground text-sm leading-5">
										{t("admin.orders.updateStatus.refund.help")}
									</p>

									<div className="grid gap-3 sm:grid-cols-2">
										<div>
											<span className="text-muted-foreground text-xs">
												{t("admin.orders.updateStatus.refund.method")} <RequiredMark />
											</span>
											<CustomSelect
												ariaLabel={t("admin.orders.updateStatus.refund.method")}
												onChange={value => setRefundMethod(value as RefundMethodEnumKey)}
												options={REFUND_METHODS.filter(method => method !== "cashback" || loyaltyEnabled).map(
													method => ({
														label: t(`admin.orders.refund.method.${method}`, { defaultValue: method }),
														value: method,
													}),
												)}
												value={refundMethod}
											/>
										</div>
										<div>
											<span className="text-muted-foreground text-xs">
												{t("admin.orders.updateStatus.refund.amount")} <RequiredMark />
											</span>
											<NumericFormat
												aria-label={t("admin.orders.updateStatus.refund.amount")}
												customInput={Input}
												decimalScale={2}
												decimalSeparator=","
												fixedDecimalScale
												isAllowed={({ floatValue }) => Math.round((floatValue ?? 0) * 100) <= refundableCents}
												onValueChange={({ floatValue }, { source }) => {
													if (source === "event") setRefundAmount(Math.round((floatValue ?? 0) * 100));
												}}
												placeholder="R$ 0,00"
												prefix="R$ "
												thousandSeparator="."
												value={(refundAmount ?? refundableCents) / 100}
											/>
										</div>
									</div>
								</div>
							)}

							{canRestoreStock && afterPreparation && (
								<label className="flex cursor-pointer items-center gap-2 text-sm">
									<Checkbox
										checked={restoreStock}
										onChange={event => setRestoreStock(event.target.checked)}
									/>
									{t("admin.orders.updateStatus.restoreStock")}
								</label>
							)}
						</div>
					)}

					{selected === "problema" && (
						<TextField
							label={t("admin.orders.updateStatus.problemReason", { defaultValue: "Motivo da pendência" })}
							onValueChange={setProblemReason}
							placeholder={t("admin.orders.updateStatus.problemReasonPlaceholder", {
								defaultValue: "Ex: Faltou um item no pedido",
							})}
							value={problemReason}
						/>
					)}

					<ModalFooter className="gap-2">
						<Button onClick={handleClose} type="button" variant="outline">
							{t("admin.orders.updateStatus.cancel")}
						</Button>
						<Button
							disabled={
								!selected ||
								patch.isPending ||
								(selected === "cancelado" && !cancelReason.trim()) ||
								(selected === "problema" && !problemReason.trim()) ||
								(selected === "cancelado" && canRefund && refundAmount === 0)
							}
							onClick={() => submit()}
							type="button"
						>
							{patch.isPending ? t("admin.orders.updateStatus.saving") : t("admin.orders.updateStatus.save")}
						</Button>
					</ModalFooter>
				</div>
			</Modal>
			<AssignCourierModal
				isOpen={courierOpen}
				layer="submodal"
				onAssigned={() => submit(true)}
				onClose={() => setCourierOpen(false)}
				onSkip={() => submit(true)}
				orderId={orderId}
				unitId={unitId}
			/>
		</>
	);
}
