import { useTranslation } from "react-i18next";
import { LuCoins } from "react-icons/lu";
import { Checkbox } from "@/components/ui/Checkbox";
import { CollapsibleSection } from "@/components/ui/CollapsibleSection";

interface LoyaltySectionProps {
	enabled: boolean;
	onChange: (enabled: boolean) => void;
}

export function LoyaltySection({ enabled, onChange }: LoyaltySectionProps) {
	const { t } = useTranslation();

	return (
		<CollapsibleSection
			icon={LuCoins}
			summary={t(enabled ? "admin.branding.loyaltyOn" : "admin.branding.loyaltyOff")}
			title={t("admin.branding.sectionLoyalty")}
		>
			<label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border p-4">
				<Checkbox checked={enabled} onChange={event => onChange(event.currentTarget.checked)} />
				<span className="text-sm">{t("admin.branding.loyaltyEnabled")}</span>
			</label>
		</CollapsibleSection>
	);
}
