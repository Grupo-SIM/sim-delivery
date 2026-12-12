import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/Modal";
import { NumericInput } from "@/components/ui/NumericInput";
import { closeActiveModalHistory } from "@/hooks/use-modal-history";
import {
	getUnitsByUnitIdProductsQueryKey,
	usePatchUnitsByUnitIdProductsByUnitProductId,
	type GetUnitsByUnitIdProducts200,
} from "@/lib/api";
import { showToast } from "@/stores";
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
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		setPrice(unitProduct.priceCentsOverride === null ? null : unitProduct.priceCentsOverride / 100);
		setCashback(unitProduct.cashbackPercentOverride);
		setError(null);
	}, [open, unitProduct]);

	async function save() {
		setError(null);
		try {
			await mutateAsync({
				data: {
					cashbackPercentOverride: cashback,
					priceCentsOverride: price === null ? null : Math.round(price * 100),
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
							decimalScale={2}
							decimalSeparator=","
							onValueChange={({ floatValue }) => setPrice(floatValue ?? null)}
							placeholder={`R$ ${(Number(product.basePriceCents) / 100).toFixed(2).replace(".", ",")}`}
							prefix="R$ "
							thousandSeparator="."
							value={price ?? ""}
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
							decimalScale={2}
							decimalSeparator=","
							onValueChange={({ floatValue }) => setCashback(floatValue ?? null)}
							placeholder="5 %"
							suffix=" %"
							value={cashback ?? ""}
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
				{error && <p className="text-destructive text-xs">{error}</p>}
				<div className="flex justify-end gap-2">
					<Button disabled={isPending} onClick={() => closeActiveModalHistory()} type="button" variant="outline">
						{t("admin.products.unitOverride.cancel")}
					</Button>
					<Button disabled={isPending} onClick={() => void save()} type="button">
						{isPending ? t("admin.products.unitOverride.saving") : t("admin.products.unitOverride.save")}
					</Button>
				</div>
			</div>
		</Modal>
	);
}
