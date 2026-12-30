import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AvailabilityWindowInput, type AvailabilityWindowValue } from "@/components/availability";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/Checkbox";
import { Modal } from "@/components/ui/Modal";
import { ModalFooter } from "@/components/ui/ModalFooter";
import { NumericInput } from "@/components/ui/NumericInput";
import { closeActiveModalHistory } from "@/hooks/use-modal-history";
import {
	type GetUnitsByUnitIdProducts200,
	getUnitsByUnitIdProductsQueryKey,
	usePatchUnitsByUnitIdProductsByUnitProductId,
} from "@/lib/api";
import { showToast } from "@/stores";
import { ProductUnitOptionsEditor, type UnitOptionsDraft } from "./ProductUnitOptionsEditor";
import type { Product } from "./types";

interface ProductUnitOverrideModalProps {
	onClose: () => void;
	open: boolean;
	product: Product;
	unitId: string;
	unitName: string;
	unitProduct: GetUnitsByUnitIdProducts200[number];
}

/** Price and cashback edits made while a unit is selected become overrides of that unit only. */
export function ProductUnitOverrideModal({
	onClose,
	open,
	product,
	unitId,
	unitName,
	unitProduct,
}: ProductUnitOverrideModalProps) {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const { isPending, mutateAsync } = usePatchUnitsByUnitIdProductsByUnitProductId();
	const [price, setPrice] = useState<number | null>(null);
	const [cashback, setCashback] = useState<number | null>(null);
	const [customWindow, setCustomWindow] = useState(false);
	const [hours, setHours] = useState<AvailabilityWindowValue>({ availableFrom: null, availableUntil: null });
	const [options, setOptions] = useState<UnitOptionsDraft>({ additional: [], excluded: [], overrides: [] });
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		setPrice(unitProduct.priceCentsOverride === null ? null : Number(unitProduct.priceCentsOverride) / 100);
		setCashback(unitProduct.cashbackPercentOverride);
		setCustomWindow(unitProduct.windowOverridden);
		setHours({ availableFrom: unitProduct.availableFrom, availableUntil: unitProduct.availableUntil });
		setOptions({
			additional: unitProduct.additionalOptions.map(option => ({
				...option,
				id: option.id,
				key: option.id,
				maxPerItem: option.maxPerItem === null ? null : Number(option.maxPerItem),
				priceDeltaCents: Number(option.priceDeltaCents),
				sortOrder: Number(option.sortOrder),
			})),
			excluded: unitProduct.excludedOptionIds,
			overrides: unitProduct.optionOverrides,
		});
		setError(null);
	}, [open, unitProduct]);

	async function save() {
		setError(null);
		try {
			await mutateAsync({
				data: {
					additionalOptions: options.additional
						.filter(option => option.name.trim())
						.map(({ key: _key, ...option }) => ({ ...option, name: option.name.trim() })),
					cashbackPercentOverride: cashback,
					excludedOptionIds: options.excluded,
					optionOverrides: options.overrides,
					priceCentsOverride: price === null ? null : Math.round(price * 100),
					window: customWindow ? hours : null,
				},
				unitId,
				unitProductId: unitProduct.id,
			});
			await queryClient.invalidateQueries({ queryKey: getUnitsByUnitIdProductsQueryKey(unitId) });
			showToast(t("admin.products.unitOverride.saved"), "positive");
			closeActiveModalHistory();
		} catch {
			setError(t("admin.products.unitOverride.error"));
		}
	}

	return (
		<Modal
			isOpen={open}
			maxWidth="720px"
			onClose={onClose}
			title={t("admin.products.unitOverride.title", { title: product.title, unit: unitName })}
			urlKey="product-unit-override"
			urlState={open ? unitProduct.id : undefined}
		>
			<div className="space-y-4">
				<p className="text-muted-foreground text-sm">
					{t("admin.products.unitOverride.hint", { unit: unitName })}
				</p>
				<div className="space-y-1">
					<span className="font-medium text-sm">{t("admin.products.unitOverride.price")}</span>
					<div className="flex gap-2">
						<NumericInput
							aria-label={t("admin.products.unitOverride.price")}
							decimalScale={2}
							decimalSeparator=","
							onValueChange={({ floatValue, isEmpty }) => setPrice(isEmpty ? null : floatValue)}
							placeholder={`R$ ${(Number(product.basePriceCents) / 100).toFixed(2).replace(".", ",")}`}
							prefix="R$ "
							thousandSeparator="."
							value={price}
						/>
						<Button disabled={price === null} onClick={() => setPrice(null)} type="button" variant="outline">
							{t("admin.products.unitOverride.restore")}
						</Button>
					</div>
				</div>
				<div className="space-y-1">
					<span className="font-medium text-sm">{t("admin.products.unitOverride.cashback")}</span>
					<div className="flex gap-2">
						<NumericInput
							aria-label={t("admin.products.unitOverride.cashback")}
							decimalScale={2}
							decimalSeparator=","
							onValueChange={({ floatValue, isEmpty }) => setCashback(isEmpty ? null : floatValue)}
							placeholder="5 %"
							suffix=" %"
							value={cashback}
						/>
						<Button
							disabled={cashback === null}
							onClick={() => setCashback(null)}
							type="button"
							variant="outline"
						>
							{t("admin.products.unitOverride.restore")}
						</Button>
					</div>
				</div>
				<div className="space-y-2 border-border border-t pt-4">
					{/* biome-ignore lint/a11y/noLabelWithoutControl: Checkbox is a custom control nested in the label. */}
					<label className="flex cursor-pointer items-center gap-2 font-medium text-sm">
						<Checkbox
							checked={customWindow}
							onChange={event => setCustomWindow(event.currentTarget.checked)}
						/>
						{t("admin.products.unitOverride.window")}
					</label>
					{customWindow ? (
						<AvailabilityWindowInput key={unitProduct.id} onChange={setHours} value={hours} />
					) : (
						<p className="text-muted-foreground text-xs">
							{t("admin.products.unitOverride.windowInherited")}
						</p>
					)}
				</div>
				<ProductUnitOptionsEditor draft={options} onChange={setOptions} productId={product.id} />
				{error && <p className="text-destructive text-xs">{error}</p>}
				<ModalFooter className="gap-2">
					<Button
						disabled={isPending}
						onClick={() => closeActiveModalHistory()}
						type="button"
						variant="outline"
					>
						{t("admin.products.unitOverride.cancel")}
					</Button>
					<Button disabled={isPending} onClick={() => void save()} type="button">
						{isPending ? t("admin.products.unitOverride.saving") : t("admin.products.unitOverride.save")}
					</Button>
				</ModalFooter>
			</div>
		</Modal>
	);
}
