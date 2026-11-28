import { useTranslation } from "react-i18next";
import type { AvailabilityWindowValue } from "./AvailabilityWindowInput";

/** Read-only text for a window; both bounds empty means "unit hours". */
export function AvailabilityWindowSummary({ availableFrom, availableUntil }: AvailabilityWindowValue) {
	const { t } = useTranslation();

	if (!availableFrom && !availableUntil) {
		return <span className="text-muted-foreground">{t("admin.availability.default")}</span>;
	}

	return (
		<span>
			{availableFrom ?? t("admin.availability.unitOpening")} – {availableUntil ?? t("admin.availability.unitClosing")}
		</span>
	);
}
