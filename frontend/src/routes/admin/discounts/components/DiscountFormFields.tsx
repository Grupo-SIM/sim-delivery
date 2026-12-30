import { useTranslation } from "react-i18next";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { DateTimePicker } from "@/components/ui/DateTimePicker";
import { Input } from "@/components/ui/input";
import { RequiredMark } from "@/components/ui/label";
import { NumericInput } from "@/components/ui/NumericInput";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import type { GetCategories200, GetProducts200, GetTags200, GetUnits200 } from "@/lib/api";
import { TargetPicker } from "./TargetPicker";
import type { DiscountFormState } from "./types";

interface DiscountFormFieldsProps {
	canChooseAllUnits: boolean;
	categories: GetCategories200 | undefined;
	onChange: (next: Partial<DiscountFormState>) => void;
	products: GetProducts200 | undefined;
	tags: GetTags200 | undefined;
	units: GetUnits200 | undefined;
	value: DiscountFormState;
}

export function DiscountFormFields({
	canChooseAllUnits,
	categories,
	onChange,
	products,
	tags,
	units,
	value,
}: DiscountFormFieldsProps) {
	const { t } = useTranslation();
	const [localName, setLocalName, flushName] = useDebouncedInput(value.name, name => onChange({ name }));
	const isFixed = value.type === "fixed";

	return (
		<div className="space-y-4">
			<div className="grid items-start gap-4 md:grid-cols-2">
				{/* biome-ignore lint/a11y/noLabelWithoutControl: Input is a custom control nested in the label. */}
				<label className="grid content-start gap-2 font-medium text-sm">
					<span>
						{t("admin.discounts.form.name")} <RequiredMark />
					</span>
					<Input
						name="discount-name"
						onBlur={flushName}
						onChange={event => setLocalName(event.currentTarget.value)}
						placeholder={t("admin.discounts.form.namePlaceholder")}
						required
						value={localName}
					/>
				</label>
				<div className="grid content-start gap-2 font-medium text-sm">
					<span>
						{t("admin.discounts.form.kind")} <RequiredMark />
					</span>
					<CustomSelect
						ariaLabel={t("admin.discounts.form.kind")}
						onChange={kind => onChange({ kind: kind as DiscountFormState["kind"] })}
						options={[
							{ label: t("admin.discounts.kinds.real"), value: "real" },
							{ label: t("admin.discounts.kinds.fake"), value: "fake" },
						]}
						value={value.kind}
					/>
					<p className="font-normal text-muted-foreground text-xs">
						{t(`admin.discounts.kindHints.${value.kind}`)}
					</p>
				</div>
			</div>

			<div className="grid items-start gap-4 md:grid-cols-2">
				<div className="grid content-start gap-2 font-medium text-sm">
					<span>
						{t("admin.discounts.form.type")} <RequiredMark />
					</span>
					<CustomSelect
						ariaLabel={t("admin.discounts.form.type")}
						onChange={type => onChange({ type: type as DiscountFormState["type"], value: 0 })}
						options={[
							{ label: t("admin.discounts.types.percent"), value: "percent" },
							{ label: t("admin.discounts.types.fixed"), value: "fixed" },
						]}
						value={value.type}
					/>
				</div>
				<div className="grid content-start gap-2 font-medium text-sm">
					<span>
						{t("admin.discounts.form.value")} <RequiredMark />
					</span>
					<NumericInput
						aria-label={t("admin.discounts.form.value")}
						decimalScale={isFixed ? 2 : 0}
						onValueChange={({ floatValue }) =>
							onChange({ value: Math.round((floatValue ?? 0) * (isFixed ? 100 : 1)) })
						}
						placeholder={isFixed ? "R$ 5,00" : "20%"}
						prefix={isFixed ? "R$ " : ""}
						suffix={isFixed ? "" : "%"}
						value={isFixed ? value.value / 100 : value.value}
					/>
				</div>
			</div>

			<div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-4">
				<TargetPicker
					allLabel={t("admin.discounts.form.allProducts")}
					emptyLabel={t("admin.discounts.form.noneProducts")}
					kind="products"
					label={t("admin.discounts.form.products")}
					noOptionsLabel={t("admin.discounts.form.noProducts")}
					onChange={productIds => onChange({ productIds })}
					options={(products ?? []).map(product => ({ id: product.id, label: product.title }))}
					searchPlaceholder={t("admin.discounts.picker.search.products")}
					selected={value.productIds}
				/>
				<TargetPicker
					allLabel={t("admin.discounts.form.allCategories")}
					emptyLabel={t("admin.discounts.form.noneCategories")}
					kind="categories"
					label={t("admin.discounts.form.categories")}
					noOptionsLabel={t("admin.discounts.form.noCategoriesRegistered")}
					onChange={categoryIds => onChange({ categoryIds })}
					options={(categories ?? []).map(category => ({ id: category.id, label: category.name }))}
					searchPlaceholder={t("admin.discounts.picker.search.categories")}
					selected={value.categoryIds}
				/>
				<TargetPicker
					allLabel={t("admin.discounts.form.allTags")}
					emptyLabel={t("admin.discounts.form.noneTags")}
					kind="tags"
					label={t("admin.discounts.form.tags")}
					noOptionsLabel={t("admin.discounts.form.noTagsRegistered")}
					onChange={tagIds => onChange({ tagIds })}
					options={(tags ?? []).map(tag => ({ id: tag.id, label: tag.name }))}
					searchPlaceholder={t("admin.discounts.picker.search.tags")}
					selected={value.tagIds}
				/>
				<TargetPicker
					allLabel={t(
						canChooseAllUnits ? "admin.discounts.form.allUnits" : "admin.discounts.form.allAssignedUnits",
					)}
					emptyLabel={t(
						canChooseAllUnits ? "admin.discounts.form.allUnits" : "admin.discounts.form.chooseUnits",
					)}
					emptyMeansAll={canChooseAllUnits}
					kind="units"
					label={t("admin.discounts.form.units")}
					noOptionsLabel={t("admin.discounts.form.noUnits")}
					onChange={unitIds => onChange({ unitIds })}
					options={(units ?? []).map(unit => ({ id: unit.id, label: unit.name }))}
					searchPlaceholder={t("admin.discounts.picker.search.units")}
					selected={value.unitIds}
				/>
			</div>
			<p className="text-muted-foreground text-xs">{t("admin.discounts.form.targetsHint")}</p>

			<div className="grid items-start gap-4 md:grid-cols-2">
				<div className="grid content-start gap-2 font-medium text-sm">
					<span>{t("admin.discounts.form.startsAt")}</span>
					<DateTimePicker
						ariaLabel={t("admin.discounts.form.startsAt")}
						onChange={startsAt => onChange({ startsAt })}
						value={value.startsAt}
					/>
				</div>
				<div className="grid content-start gap-2 font-medium text-sm">
					<span>{t("admin.discounts.form.endsAt")}</span>
					<DateTimePicker
						ariaLabel={t("admin.discounts.form.endsAt")}
						onChange={endsAt => onChange({ endsAt })}
						value={value.endsAt}
					/>
				</div>
			</div>
		</div>
	);
}
