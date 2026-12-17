import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { MediaUrlInput } from "@/components/ui/MediaUrlInput";
import { FONT_SCALE_OPTIONS, FONT_WEIGHT_OPTIONS } from "./types";
import { useGoogleFont } from "@/hooks/use-google-font";
import type { MediaAsset } from "@/lib/api";

interface FontFieldProps {
	label: string;
	onUrlChange: (value: string) => void;
	onFamilyChange: (value: string) => void;
	previewLabel: string;
	sampleClassName?: string;
	sampleText: string;
	family: string;
	url: string;
	uploadAsset: MediaAsset;
	onUploadError: () => void;
	scale: string;
	onScaleChange: (value: string) => void;
	weight: string;
	onWeightChange: (value: string) => void;
}

export function FontField({
	label,
	onUrlChange,
	onFamilyChange,
	previewLabel,
	sampleClassName,
	sampleText,
	family,
	url,
	uploadAsset,
	onUploadError,
	scale,
	onScaleChange,
	weight,
	onWeightChange,
}: FontFieldProps) {
	const { t } = useTranslation();
	const [custom, setCustom] = useState(false);
	useGoogleFont(url ? "" : family);
	useGoogleFont("Montserrat");
	useGoogleFont("Poppins");
	const popularFonts = ["Inter", "Montserrat", "Poppins", "Arial", "Times New Roman"];
	const options = popularFonts.map(name => ({ label: name, value: name, fontFamily: `"${name}"` }));
	options.push({ label: `${t("admin.branding.fontFileUrl")} / ${t("admin.branding.fontUpload")}`, value: "custom", fontFamily: "inherit" });
	const scaleOptions = [
		{ label: t("admin.branding.fontScaleDefault"), value: "" },
		...FONT_SCALE_OPTIONS.filter(value => value !== 100).map(value => ({ label: `${value}%`, value: String(value) })),
	];
	const weightOptions = [
		{ label: t("admin.branding.fontWeightDefault"), value: "" },
		...FONT_WEIGHT_OPTIONS.filter(value => value !== 400).map(value => ({ label: t(`admin.branding.fontWeight${value}`), value: String(value) })),
	];
	const selected = !custom && !url && popularFonts.includes(family) ? family : "custom";

	return (
		<div className="space-y-3">
			<div className="space-y-1">
				<span className="font-medium text-sm">{label}</span>
				<CustomSelect
					ariaLabel={label}
					onChange={value => {
						setCustom(value === "custom");
						if (value !== "custom") onFamilyChange(value);
					}}
					options={options}
					value={selected}
				/>
				<MediaUrlInput
					asset={uploadAsset}
					onUploadError={onUploadError}
					onValueChange={onUrlChange}
					uploadLabel={t("admin.branding.fontUpload")}
					value={url}
				/>
			</div>

			<div className="grid gap-3 sm:grid-cols-2">
				<div className="space-y-1">
					<span className="font-medium text-sm">{t("admin.branding.fontScale")}</span>
					<CustomSelect ariaLabel={t("admin.branding.fontScale")} onChange={onScaleChange} options={scaleOptions} value={scale} />
				</div>
				<div className="space-y-1">
					<span className="font-medium text-sm">{t("admin.branding.fontWeight")}</span>
					<CustomSelect ariaLabel={t("admin.branding.fontWeight")} onChange={onWeightChange} options={weightOptions} value={weight} />
				</div>
			</div>

			{family && (
				<div className="rounded border border-border p-3">
					<p className="mb-2 font-medium text-muted-foreground text-xs uppercase">{previewLabel}</p>
					<p className={sampleClassName} style={{ fontFamily: `"${family}", sans-serif`, fontSize: scale ? `${Number(scale) / 100}em` : undefined, fontWeight: weight ? Number(weight) : undefined }}>
						{sampleText}
					</p>
				</div>
			)}
		</div>
	);
}
