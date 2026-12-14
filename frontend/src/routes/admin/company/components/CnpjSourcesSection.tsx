import { useTranslation } from "react-i18next";
import { LuFileText } from "react-icons/lu";
import { CollapsibleSection } from "@/components/ui/CollapsibleSection";
import { CustomSelect } from "@/components/ui/CustomSelect";

type CnpjSource = "COMPANY" | "UNIT";

interface CnpjSourcesSectionProps {
	onChange: (value: CnpjSource) => void;
	source: CnpjSource;
}

export function CnpjSourcesSection({ onChange, source }: CnpjSourcesSectionProps) {
	const { t } = useTranslation();
	const label = t("admin.branding.cnpjSources.label");
	return (
		<CollapsibleSection
			icon={LuFileText}
			summary={t(source === "UNIT" ? "admin.branding.cnpjSources.unit" : "admin.branding.cnpjSources.company")}
			title={t("admin.branding.cnpjSources.title")}
		>
			<div className="space-y-2">
				<span className="font-medium text-sm">{label}</span>
				<CustomSelect
					ariaLabel={label}
					onChange={next => onChange(next as CnpjSource)}
					options={[
						{ label: t("admin.branding.cnpjSources.unit"), value: "UNIT" },
						{ label: t("admin.branding.cnpjSources.company"), value: "COMPANY" },
					]}
					value={source}
				/>
				<p className="text-muted-foreground text-xs">{t("admin.branding.cnpjSources.hint")}</p>
			</div>
		</CollapsibleSection>
	);
}
