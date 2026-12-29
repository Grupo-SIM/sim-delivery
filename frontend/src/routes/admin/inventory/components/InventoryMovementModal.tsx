import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { RequiredMark } from "@/components/ui/label";
import { Modal } from "@/components/ui/Modal";
import { ModalFooter } from "@/components/ui/ModalFooter";
import { NumericInput } from "@/components/ui/NumericInput";
import { TextField } from "@/components/ui/TextField";
import { useAdminUnitScope } from "@/hooks/use-admin-unit-scope";
import {
	getInventoryOverviewQueryKey,
	useGetInventoryItems,
	useGetUnits,
	usePostInventoryMovements,
} from "@/lib/api";
import { showAlert, showToast } from "@/stores";

export function InventoryMovementModal({
	initialInventoryItemId = "",
	initialType,
	initialUnitId = "",
	isOpen,
	onClose,
}: {
	initialInventoryItemId?: string;
	initialType?: "entry" | "adjustment" | "loss";
	initialUnitId?: string;
	isOpen: boolean;
	onClose: () => void;
}) {
	const { t } = useTranslation();
	const client = useQueryClient();
	const { data: items = [] } = useGetInventoryItems({ active: true });
	const { data: units = [] } = useGetUnits();
	const mutation = usePostInventoryMovements();
	const [inventoryItemId, setInventoryItemId] = useState(initialInventoryItemId);
	const { unitId: scopeUnitId } = useAdminUnitScope();
	const defaultUnitId = initialUnitId || scopeUnitId;
	const [unitId, setUnitId] = useState(defaultUnitId);
	const [type, setType] = useState<"entry" | "adjustment" | "loss">(initialType ?? "entry");
	const [quantity, setQuantity] = useState(0);
	const [totalCostCents, setTotalCostCents] = useState(0);
	const [reason, setReason] = useState("");

	useEffect(() => {
		setUnitId(defaultUnitId);
	}, [defaultUnitId]);

	// The modal stays mounted: what the row knows only arrives when it opens.
	useEffect(() => {
		if (!isOpen) return;
		setInventoryItemId(initialInventoryItemId);
		setType(initialType ?? "entry");
	}, [initialInventoryItemId, initialType, isOpen]);

	function close() {
		setInventoryItemId(initialInventoryItemId);
		setUnitId(defaultUnitId);
		setType(initialType ?? "entry");
		setQuantity(0);
		setTotalCostCents(0);
		setReason("");
		onClose();
	}

	function submit() {
		const trimmedReason = reason.trim();
		mutation.mutate(
			{
				data: {
					inventoryItemId,
					quantity,
					reason: trimmedReason,
					type,
					...(type === "entry" ? { unitCostCents: Math.round(totalCostCents / quantity) } : {}),
					unitId,
				},
			},
			{
				onError: () => void showAlert(t("admin.inventory.movement.error")),
				onSuccess: () => {
					void client.invalidateQueries({ queryKey: getInventoryOverviewQueryKey() });
					showToast(t("admin.inventory.movement.success"), "positive");
					close();
				},
			},
		);
	}

	const itemIsKnown = Boolean(initialInventoryItemId);
	const unitIsKnown = Boolean(initialUnitId);
	const typeIsKnown = initialType !== undefined;
	const requiresTotalCost = type === "entry";

	return (
		<Modal
			isOpen={isOpen}
			onClose={close}
			title={t(itemIsKnown ? "admin.inventory.movement.quickTitle" : "admin.inventory.movement.title")}
			urlKey="inventory-movement"
		>
			<div className="space-y-4">
				{!unitIsKnown && (
					<div>
						<span className="mb-1 block font-medium text-sm">
							{t("admin.inventory.fields.unit")} <RequiredMark />
						</span>
						<CustomSelect
							ariaLabel={t("admin.inventory.fields.unit")}
							onChange={setUnitId}
							options={units.map(unit => ({ label: unit.name, value: unit.id }))}
							value={unitId}
						/>
					</div>
				)}
				{!itemIsKnown && (
					<div>
						<span className="mb-1 block font-medium text-sm">
							{t("admin.inventory.fields.item")} <RequiredMark />
						</span>
						<CustomSelect
							ariaLabel={t("admin.inventory.fields.item")}
							onChange={setInventoryItemId}
							options={items.map(item => ({ label: item.name, value: item.id }))}
							value={inventoryItemId}
						/>
					</div>
				)}
				{!typeIsKnown && (
					<div>
						<span className="mb-1 block font-medium text-sm">
							{t("admin.inventory.fields.type")} <RequiredMark />
						</span>
						<CustomSelect
							ariaLabel={t("admin.inventory.fields.type")}
							onChange={value => setType(value as typeof type)}
							options={[
								{ label: t("admin.inventory.types.entry"), value: "entry" },
								{ label: t("admin.inventory.types.loss"), value: "loss" },
								{ label: t("admin.inventory.types.adjustment"), value: "adjustment" },
							]}
							value={type}
						/>
					</div>
				)}
				<div>
					<span className="mb-1 block font-medium text-sm">
						{t(
							type === "adjustment" ? "admin.inventory.fields.newBalance" : "admin.inventory.fields.quantity",
						)}{" "}
						<RequiredMark />
					</span>
					<NumericInput
						aria-label={t(
							type === "adjustment" ? "admin.inventory.fields.newBalance" : "admin.inventory.fields.quantity",
						)}
						decimalScale={3}
						onValueChange={({ floatValue }) => setQuantity(floatValue)}
						placeholder="Ex: 10,000"
						value={quantity}
					/>
				</div>
				{requiresTotalCost && (
					<div>
						<span className="mb-1 block font-medium text-sm">
							{t("admin.inventory.fields.totalCost")} <RequiredMark />
						</span>
						<NumericInput
							aria-label={t("admin.inventory.fields.totalCost")}
							decimalScale={2}
							onValueChange={({ floatValue }) => setTotalCostCents(Math.round(floatValue * 100))}
							placeholder="R$ 100,00"
							prefix="R$ "
							value={totalCostCents / 100}
						/>
					</div>
				)}
				<TextField
					label={t("admin.inventory.fields.reason")}
					onValueChange={setReason}
					placeholder="Ex: Compra semanal"
					value={reason}
				/>
				<ModalFooter className="gap-2">
					<Button onClick={close} type="button" variant="outline">
						{t("actions.cancel")}
					</Button>
					<Button
						disabled={
							!unitId ||
							!inventoryItemId ||
							(type === "adjustment" ? quantity < 0 : quantity <= 0) ||
							(requiresTotalCost && totalCostCents <= 0) ||
							mutation.isPending
						}
						onClick={submit}
						type="button"
					>
						{t("admin.inventory.actions.save")}
					</Button>
				</ModalFooter>
			</div>
		</Modal>
	);
}
