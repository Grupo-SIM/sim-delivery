import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { Modal } from "@/components/ui/Modal";
import { ModalFooter } from "@/components/ui/ModalFooter";
import { Skeleton } from "@/components/ui/Skeleton";
import { TextField } from "@/components/ui/TextField";
import { getDeliveriesQueryKey, getOrdersQueryKey, useGetStaffCouriers, usePostDeliveries } from "@/lib/api";
import { showAlert, showToast } from "@/stores";

interface AssignCourierModalProps {
	currentCourierId?: string | null;
	isOpen: boolean;
	layer?: "modal" | "submodal";
	onAssigned?: () => void;
	onClose: () => void;
	/** Proceeds without assigning a courier. */
	onSkip?: () => void;
	orderId: string;
	/** Unit of the order; only its staff can be picked. */
	unitId: string | undefined;
}

export function AssignCourierModal({
	currentCourierId,
	isOpen,
	layer,
	onAssigned,
	onClose,
	onSkip,
	orderId,
	unitId,
}: AssignCourierModalProps) {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const assign = usePostDeliveries();
	const { data: couriers, isPending: couriersPending } = useGetStaffCouriers(
		{ unitId },
		{ query: { enabled: isOpen && Boolean(unitId) } },
	);

	const [courierId, setCourierId] = useState("");
	const [search, setSearch] = useState("");

	useEffect(() => {
		if (isOpen) setCourierId(currentCourierId ?? "");
	}, [currentCourierId, isOpen]);

	const availableCouriers = (couriers ?? []).filter(courier =>
		courier.name.toLocaleLowerCase("pt-BR").includes(search.trim().toLocaleLowerCase("pt-BR")),
	);
	const courierOptions = availableCouriers.map(courier => ({ label: courier.name, value: courier.id }));

	function handleClose() {
		setCourierId("");
		setSearch("");
		onClose();
	}

	function submit() {
		if (!courierId) return;

		assign.mutate(
			{ data: { courierId, orderId } },
			{
				onError: () => void showAlert(t("admin.deliveries.assign.error")),
				onSuccess: () => {
					queryClient.invalidateQueries({ queryKey: getDeliveriesQueryKey() });
					queryClient.invalidateQueries({ queryKey: getOrdersQueryKey() });
					showToast(t("admin.deliveries.assign.assigned"), "positive");
					handleClose();
					onAssigned?.();
				},
			},
		);
	}

	return (
		<Modal
			isOpen={isOpen}
			layer={layer}
			maxWidth="420px"
			onClose={handleClose}
			title={t("admin.deliveries.assign.title")}
			urlKey="order-courier-assign"
			urlState={orderId ?? undefined}
		>
			<div className="space-y-4">
				{couriersPending ? (
					<Skeleton className="h-10 w-full" />
				) : (
					<>
						<TextField
							label="Buscar entregador"
							onValueChange={setSearch}
							placeholder="Ex: Maria Silva"
							value={search}
						/>
						{availableCouriers.length === 0 ? (
							<p className="text-muted-foreground text-sm">
								{t("admin.deliveries.assign.noAvailableCouriers")}
							</p>
						) : (
							<>
								<p className="font-medium text-sm">{t("admin.deliveries.assign.courier")}</p>
								<CustomSelect
									ariaLabel={t("admin.deliveries.assign.courier")}
									className="w-full"
									onChange={setCourierId}
									options={courierOptions}
									value={courierId}
								/>
							</>
						)}
					</>
				)}

				<ModalFooter className="gap-2">
					<Button onClick={handleClose} type="button" variant="outline">
						{t("admin.deliveries.assign.cancel")}
					</Button>
					{onSkip && (
						<Button
							onClick={() => {
								handleClose();
								onSkip();
							}}
							type="button"
							variant="outline"
						>
							{t("admin.deliveries.assign.skip")}
						</Button>
					)}
					<Button
						disabled={!courierId || assign.isPending || couriersPending || availableCouriers.length === 0}
						onClick={submit}
						type="button"
					>
						{assign.isPending ? t("admin.deliveries.assign.saving") : t("admin.deliveries.assign.save")}
					</Button>
				</ModalFooter>
			</div>
		</Modal>
	);
}
