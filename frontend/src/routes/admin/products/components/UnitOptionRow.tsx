import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/Checkbox";
import { Input } from "@/components/ui/input";
import { NumericInput } from "@/components/ui/NumericInput";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import type { UnitOptionOverride } from "./unit-override-types";

interface UnitOptionRowProps {
	baseName: string;
	basePriceCents: number;
	hidden: boolean;
	onHiddenChange: (hidden: boolean) => void;
	onOverrideChange: (override: Pick<UnitOptionOverride, "name" | "priceDeltaCents">) => void;
	override: UnitOptionOverride | undefined;
}

/** One shared option: hide it in this unit or override its name/price (empty inherits). */
export function UnitOptionRow({
	baseName,
	basePriceCents,
	hidden,
	onHiddenChange,
	onOverrideChange,
	override,
}: UnitOptionRowProps) {
	const { t } = useTranslation();
	const [name, setName] = useState(override?.name ?? "");
	const [localName, setLocalName, flushName] = useDebouncedInput(name, value => {
		setName(value);
		onOverrideChange({ name: value.trim() || null, priceDeltaCents: override?.priceDeltaCents ?? null });
	});

	return (
		<div className="grid items-center gap-2 rounded border border-border p-2 sm:grid-cols-[auto_1fr_8rem]">
			<Checkbox
				aria-label={t("admin.products.unitOverride.optionVisible", { name: baseName })}
				checked={!hidden}
				onChange={event => onHiddenChange(!event.currentTarget.checked)}
			/>
			<Input
				disabled={hidden}
				onBlur={flushName}
				onChange={event => setLocalName(event.currentTarget.value)}
				placeholder={baseName}
				value={localName}
			/>
			<NumericInput
				aria-label={`${t("admin.products.options.priceDelta")}: ${baseName}`}
				decimalScale={2}
				decimalSeparator=","
				disabled={hidden}
				onValueChange={({ floatValue, isEmpty }) =>
					onOverrideChange({
						name: override?.name ?? null,
						priceDeltaCents: isEmpty ? null : Math.round(floatValue * 100),
					})
				}
				placeholder={`R$ ${(basePriceCents / 100).toFixed(2).replace(".", ",")}`}
				prefix="R$ "
				thousandSeparator="."
				value={override?.priceDeltaCents == null ? null : Number(override.priceDeltaCents) / 100}
			/>
		</div>
	);
}
