import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { NumericInput } from "@/components/ui/NumericInput";

export interface DeliveryFeeValues {
	etaMaxMinutes: number | null;
	etaMinMinutes: number | null;
	feeReais: number;
}

interface DeliveryFeeRowProps extends DeliveryFeeValues {
	/** Label and control of the first field: the radius input or the neighborhood selector. */
	leading: ReactNode;
	onChange: (patch: Partial<DeliveryFeeValues>) => void;
	onRemove: () => void;
}

/** One fee band of a unit: a leading field (radius or neighborhood) plus fee, min/max time and remove. */
export function DeliveryFeeRow({
	etaMaxMinutes,
	etaMinMinutes,
	feeReais,
	leading,
	onChange,
	onRemove,
}: DeliveryFeeRowProps) {
	const { t } = useTranslation();

	return (
		<div className="flex flex-wrap items-end gap-2">
			{leading}
			<div className="space-y-1">
				<span className="text-muted-foreground text-xs">{t("admin.units.deliveryZones.fee")}</span>
				<NumericInput
					aria-label={t("admin.units.deliveryZones.fee")}
					className="w-28"
					decimalScale={2}
					decimalSeparator=","
					onValueChange={({ floatValue }) => onChange({ feeReais: floatValue ?? 0 })}
					placeholder="R$ 5,00"
					prefix="R$ "
					thousandSeparator="."
					value={feeReais}
				/>
			</div>
			<div className="space-y-1">
				<span className="text-muted-foreground text-xs">{t("admin.units.deliveryZones.etaMin")}</span>
				<NumericInput
					aria-label={t("admin.units.deliveryZones.etaMin")}
					className="w-20"
					decimalScale={0}
					onValueChange={({ floatValue }) => onChange({ etaMinMinutes: floatValue ?? null })}
					placeholder="20"
					suffix=" min"
					value={etaMinMinutes}
				/>
			</div>
			<div className="space-y-1">
				<span className="text-muted-foreground text-xs">{t("admin.units.deliveryZones.etaMax")}</span>
				<NumericInput
					aria-label={t("admin.units.deliveryZones.etaMax")}
					className="w-20"
					decimalScale={0}
					onValueChange={({ floatValue }) => onChange({ etaMaxMinutes: floatValue ?? null })}
					placeholder="30"
					suffix=" min"
					value={etaMaxMinutes}
				/>
			</div>
			<Button onClick={onRemove} size="sm" type="button" variant="outline">
				{t("admin.units.deliveryZones.remove")}
			</Button>
		</div>
	);
}
