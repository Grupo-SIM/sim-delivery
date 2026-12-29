import { useId, useState } from "react";
import { LuClock3, LuTimerOff } from "react-icons/lu";
import { NumericFormat } from "react-number-format";
import { Button } from "@/components/ui/button";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/Modal";
import { ModalFooter } from "@/components/ui/ModalFooter";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import { closeActiveModalHistory } from "@/hooks/use-modal-history";
import { useGetStaff } from "@/lib/api";

interface PhaseEstimateModalProps {
	isOpen: boolean;
	isPending: boolean;
	initialMinutes?: number;
	onClose: () => void;
	onConfirm: (minutes?: number, preparedById?: string) => void;
	orderId?: string;
	showKitchenSelect?: boolean;
	status: "em_preparo";
	/** Unit of the order; only its staff can be picked. */
	unitId: string | undefined;
}

export function PhaseEstimateModal({
	isOpen,
	isPending,
	initialMinutes = 15,
	onClose,
	onConfirm,
	orderId,
	showKitchenSelect = false,
	status,
	unitId,
}: PhaseEstimateModalProps) {
	const { data: staff, isPending: staffPending } = useGetStaff(
		{ unitId },
		{ query: { enabled: isOpen && showKitchenSelect && Boolean(unitId) } },
	);
	const minutesId = useId();
	const [preparedById, setPreparedById] = useState("");
	const kitchenOptions = [
		{ label: "Sem cozinheiro", value: "" },
		...(staff ?? [])
			.filter(member => member.role === "kitchen")
			.map(member => ({ label: member.name, value: member.id })),
	];
	const [minutes, setMinutes] = useDebouncedInput(String(initialMinutes), () => undefined);
	const parsedMinutes = Number.parseInt(minutes, 10);
	const isValid = Number.isInteger(parsedMinutes) && parsedMinutes >= 1 && parsedMinutes <= 1440;

	return (
		<Modal
			isOpen={isOpen}
			layer="submodal"
			maxWidth="520px"
			onClose={onClose}
			title={
				<span className="flex items-center gap-3">
					<span className="grid size-10 place-items-center rounded-xl bg-primary/10 text-primary">
						<LuClock3 className="size-5" />
					</span>
					<span>Estimar tempo de preparo</span>
				</span>
			}
			urlKey="order-phase-estimate"
			urlState={orderId ? `${orderId}:${status}` : undefined}
		>
			<div className="space-y-6">
				<p className="max-w-md text-muted-foreground text-sm leading-6">
					Defina quando esta etapa deve terminar. Cliente verá a previsão de horário no acompanhamento do
					pedido.
				</p>
				<div className="rounded-xl border bg-muted/30 p-4">
					<label className="block space-y-2" htmlFor={minutesId}>
						<span className="font-semibold text-sm">Tempo estimado</span>
						<NumericFormat
							allowNegative={false}
							customInput={Input}
							decimalScale={0}
							id={minutesId}
							inputMode="numeric"
							name="estimatedMinutes"
							onValueChange={({ value }) => setMinutes(value)}
							placeholder="Ex.: 15"
							suffix=" min"
							value={minutes}
						/>
					</label>
					<fieldset aria-label="Sugestões de tempo" className="mt-3 flex flex-wrap gap-2">
						{[15, 30, 45, 60].map(value => (
							<Button
								className="h-8 min-w-12 px-2 text-xs"
								key={value}
								onClick={() => setMinutes(String(value))}
								type="button"
								variant={minutes === String(value) ? "default" : "outline"}
							>
								{value} min
							</Button>
						))}
					</fieldset>
				</div>
				{showKitchenSelect && (
					<div className="space-y-2">
						<p className="font-semibold text-sm">Cozinheiro</p>
						<CustomSelect
							ariaLabel="Cozinheiro"
							className="w-full"
							disabled={staffPending}
							onChange={setPreparedById}
							options={kitchenOptions}
							value={preparedById}
						/>
					</div>
				)}
				<ModalFooter className="justify-between">
					<Button
						className="sm:self-start"
						onClick={() => closeActiveModalHistory()}
						type="button"
						variant="outline"
					>
						Cancelar
					</Button>
					<div className="grid gap-2 sm:flex">
						<Button
							disabled={isPending}
							onClick={() => onConfirm(undefined, preparedById || undefined)}
							type="button"
							variant="outline"
						>
							<LuTimerOff className="size-4" />
							Sem estimativa
						</Button>
						<Button
							disabled={!isValid || isPending}
							onClick={() => onConfirm(parsedMinutes, preparedById || undefined)}
							type="button"
						>
							{isPending ? "Atualizando..." : "Confirmar previsão"}
						</Button>
					</div>
				</ModalFooter>
			</div>
		</Modal>
	);
}
