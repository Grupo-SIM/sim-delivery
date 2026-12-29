import { useState } from "react";
import { useTranslation } from "react-i18next";
import { LuTrash2 } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumericInput } from "@/components/ui/NumericInput";
import { Tooltip } from "@/components/ui/Tooltip";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import type { AdditionalOptionDraft } from "./unit-override-types";

interface UnitAdditionalOptionRowProps {
	option: AdditionalOptionDraft;
	onChange: (option: AdditionalOptionDraft) => void;
	onRemove: () => void;
}

/** Option that exists only in this unit. */
export function UnitAdditionalOptionRow({ onChange, onRemove, option }: UnitAdditionalOptionRowProps) {
	const { t } = useTranslation();
	const [name, setName] = useState(option.name);
	const [localName, setLocalName, flushName] = useDebouncedInput(name, value => {
		setName(value);
		onChange({ ...option, name: value });
	});

	return (
		<div className="grid items-center gap-2 rounded border border-border p-2 sm:grid-cols-[1fr_8rem_auto]">
			<Input
				onBlur={flushName}
				onChange={event => setLocalName(event.currentTarget.value)}
				placeholder={t("admin.products.unitOverride.additionalNamePlaceholder")}
				value={localName}
			/>
			<NumericInput
				aria-label={t("admin.products.options.priceDelta")}
				decimalScale={2}
				decimalSeparator=","
				onValueChange={({ floatValue }) =>
					onChange({ ...option, priceDeltaCents: Math.round((floatValue ?? 0) * 100) })
				}
				placeholder="R$ 3,00"
				prefix="R$ "
				thousandSeparator="."
				value={option.priceDeltaCents / 100}
			/>
			<Tooltip content={t("admin.products.unitOverride.removeAdditional")}>
				<Button
					aria-label={t("admin.products.unitOverride.removeAdditional")}
					onClick={onRemove}
					size="icon"
					type="button"
					variant="outline"
				>
					<LuTrash2 className="size-4" />
				</Button>
			</Tooltip>
		</div>
	);
}
