import { useTranslation } from "react-i18next";
import { LuType } from "react-icons/lu";
import { CollapsibleSection } from "@/components/ui/CollapsibleSection";
import { showToast } from "@/stores";
import { FontField } from "./FontField";
import type { FontsState } from "./types";

interface TypographySectionProps {
	fonts: FontsState;
	onChange: (changes: Partial<FontsState>) => void;
}

export function TypographySection({ fonts, onChange }: TypographySectionProps) {
	const { t } = useTranslation();
	const uploadError = () => showToast(t("admin.branding.uploadError"), "negative");

	const configured = [fonts.family, fonts.display].filter(Boolean);

	return (
		<CollapsibleSection
			icon={LuType}
			summary={configured.length ? configured.join(" · ") : t("admin.branding.typographySummaryEmpty")}
			title={t("admin.branding.sectionTypography")}
		>
			<FontField
				family={fonts.family}
				onFamilyChange={family => onChange({ family, familyUrl: "" })}
				label={t("admin.branding.fontFamily")}
				onUploadError={uploadError}
				onUrlChange={familyUrl => onChange({ familyUrl, ...(familyUrl && { family: "Brand Text" }) })}
				previewLabel={t("admin.branding.fontFamilyPreview")}
				sampleClassName="text-lg"
				sampleText="Aa Bb Cc 123"
				onScaleChange={familyScale => onChange({ familyScale })}
				onWeightChange={familyWeight => onChange({ familyWeight })}
				scale={fonts.familyScale}
				uploadAsset="font-family"
				weight={fonts.familyWeight}
				url={fonts.familyUrl}
			/>

			<FontField
				family={fonts.display}
				onFamilyChange={display => onChange({ display, displayUrl: "" })}
				label={t("admin.branding.fontDisplay")}
				onUploadError={uploadError}
				onUrlChange={displayUrl => onChange({ displayUrl, ...(displayUrl && { display: "Brand Display" }) })}
				previewLabel={t("admin.branding.fontDisplayPreview")}
				sampleClassName="text-2xl"
				sampleText="Aa Bb Cc 123"
				onScaleChange={displayScale => onChange({ displayScale })}
				onWeightChange={displayWeight => onChange({ displayWeight })}
				scale={fonts.displayScale}
				uploadAsset="font-display"
				weight={fonts.displayWeight}
				url={fonts.displayUrl}
			/>
		</CollapsibleSection>
	);
}
