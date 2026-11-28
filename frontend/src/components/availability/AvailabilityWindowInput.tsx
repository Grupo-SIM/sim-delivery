import { useState } from "react";
import { useTranslation } from "react-i18next";
import { MaskedInput } from "@/components/ui/MaskedInput";
import { isAllowedTime, toDigits, toTimeString } from "./time-mask";

export interface AvailabilityWindowValue {
	availableFrom: string | null;
	availableUntil: string | null;
}

interface AvailabilityWindowInputProps {
	onChange: (value: AvailabilityWindowValue) => void;
	value: AvailabilityWindowValue;
}

/** De/Até time inputs; an empty bound falls back to the unit's opening/closing time. */
export function AvailabilityWindowInput({ onChange, value }: AvailabilityWindowInputProps) {
	const { t } = useTranslation();
	const [from, setFrom] = useState(toDigits(value.availableFrom));
	const [until, setUntil] = useState(toDigits(value.availableUntil));

	return (
		<div className="flex items-center gap-2">
			<MaskedInput
				aria-label={t("admin.availability.from")}
				autoComplete="off"
				className="w-24"
				format="##:##"
				isAllowed={isAllowedTime}
				mask="_"
				name="available-from"
				onValueChange={({ value: digits }) => {
					setFrom(digits);
					onChange({ availableFrom: toTimeString(digits), availableUntil: toTimeString(until) });
				}}
				placeholder={t("admin.availability.fromPlaceholder")}
				value={from}
			/>
			<span className="text-muted-foreground">—</span>
			<MaskedInput
				aria-label={t("admin.availability.until")}
				autoComplete="off"
				className="w-24"
				format="##:##"
				isAllowed={isAllowedTime}
				mask="_"
				name="available-until"
				onValueChange={({ value: digits }) => {
					setUntil(digits);
					onChange({ availableFrom: toTimeString(from), availableUntil: toTimeString(digits) });
				}}
				placeholder={t("admin.availability.untilPlaceholder")}
				value={until}
			/>
		</div>
	);
}
