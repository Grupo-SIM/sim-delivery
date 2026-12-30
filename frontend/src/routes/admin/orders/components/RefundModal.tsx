import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { NumericFormat } from "react-number-format";
import { Button } from "@/components/ui/button";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/Modal";
import { ModalFooter } from "@/components/ui/ModalFooter";
import { TextField } from "@/components/ui/TextField";
import { useCompanyLoyaltyEnabled } from "@/hooks/use-company-loyalty";
import { getOrdersQueryKey, type RefundMethodEnumKey, usePostPaymentsByOrderIdRefund } from "@/lib/api";
import { showAlert, showToast } from "@/stores";

const REFUND_METHODS: RefundMethodEnumKey[] = ["gateway", "manual", "cashback"];

interface RefundModalProps {
	isOpen: boolean;
	onClose: () => void;
	orderId: string;
	orderTotal: number;
	refundedCents: number;
}

/** Retries a pending refund or records one made outside the system. */
export function RefundModal({ isOpen, onClose, orderId, orderTotal, refundedCents }: RefundModalProps) {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const loyaltyEnabled = useCompanyLoyaltyEnabled();
	const refund = usePostPaymentsByOrderIdRefund();
	const remainingCents = Math.max(0, orderTotal - refundedCents);
	const [method, setMethod] = useState<RefundMethodEnumKey>("gateway");
	const [amountCents, setAmountCents] = useState(remainingCents);
	const [reason, setReason] = useState("");

	function close() {
		setMethod("gateway");
		setAmountCents(remainingCents);
		setReason("");
		onClose();
	}

	function submit() {
		refund.mutate(
			{
				data: { amount: amountCents, method, reason: reason.trim() || undefined },
				orderId,
			},
			{
				onError: error => {
					const data = (error as { data?: { error?: string } }).data;
					void showAlert(
						t(`admin.orders.updateStatus.errors.${data?.error ?? "generic"}`, {
							defaultValue: t("admin.orders.updateStatus.errors.generic"),
						}),
					);
				},
				onSuccess: () => {
					void queryClient.invalidateQueries({ queryKey: getOrdersQueryKey() });
					showToast(t("admin.orders.refund.success"), "positive");
					close();
				},
			},
		);
	}

	return (
		<Modal
			isOpen={isOpen}
			maxWidth="480px"
			onClose={close}
			title={t("admin.orders.refund.title")}
			urlKey="order-refund"
		>
			<div className="space-y-4">
				<div>
					<span className="text-muted-foreground text-xs">
						{t("admin.orders.updateStatus.refund.method")}
					</span>
					<CustomSelect
						ariaLabel={t("admin.orders.updateStatus.refund.method")}
						onChange={value => setMethod(value as RefundMethodEnumKey)}
						options={REFUND_METHODS.filter(item => item !== "cashback" || loyaltyEnabled).map(item => ({
							label: t(`admin.orders.refund.method.${item}`, { defaultValue: item }),
							value: item,
						}))}
						value={method}
					/>
				</div>
				<div>
					<span className="text-muted-foreground text-xs">
						{t("admin.orders.updateStatus.refund.amount")}
					</span>
					<NumericFormat
						aria-label={t("admin.orders.updateStatus.refund.amount")}
						customInput={Input}
						decimalScale={2}
						decimalSeparator=","
						fixedDecimalScale
						isAllowed={({ floatValue }) => Math.round((floatValue ?? 0) * 100) <= remainingCents}
						onValueChange={({ floatValue }, { source }) => {
							if (source === "event") setAmountCents(Math.round((floatValue ?? 0) * 100));
						}}
						placeholder="R$ 0,00"
						prefix="R$ "
						thousandSeparator="."
						value={amountCents / 100}
					/>
				</div>
				<TextField
					label={t("admin.orders.refund.reason")}
					onValueChange={setReason}
					placeholder={t("admin.orders.refund.reasonPlaceholder")}
					value={reason}
				/>
				<ModalFooter className="gap-2">
					<Button onClick={close} type="button" variant="outline">
						{t("admin.orders.updateStatus.cancel")}
					</Button>
					<Button disabled={refund.isPending || amountCents <= 0} onClick={submit} type="button">
						{refund.isPending ? t("admin.orders.refund.submitting") : t("admin.orders.refund.submit")}
					</Button>
				</ModalFooter>
			</div>
		</Modal>
	);
}
