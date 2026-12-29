import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AvailabilityWindowInput } from "@/components/availability";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/Checkbox";
import { Input } from "@/components/ui/input";
import { Label, RequiredMark } from "@/components/ui/label";
import { MediaUrlInput } from "@/components/ui/MediaUrlInput";
import { Modal } from "@/components/ui/Modal";
import { ModalFooter } from "@/components/ui/ModalFooter";
import { NumericInput } from "@/components/ui/NumericInput";
import { useCompanyLoyaltyEnabled } from "@/hooks/use-company-loyalty";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import { closeActiveModalHistory } from "@/hooks/use-modal-history";
import { getProductsQueryKey, usePatchProductsByProductId } from "@/lib/api";
import { showToast } from "@/stores";
import { ProductOptionsEditor } from "./ProductOptionsModal";
import type { Product } from "./types";

interface ProductEditModalProps {
	onClose: () => void;
	product: Product | null;
}

export function ProductEditModal({ onClose, product }: ProductEditModalProps) {
	const { t } = useTranslation();
	const loyaltyEnabled = useCompanyLoyaltyEnabled();
	const queryClient = useQueryClient();
	const [title, setTitle] = useState("");
	const [localTitle, setLocalTitle, flushTitle] = useDebouncedInput(title, setTitle);
	const [imageUrl, setImageUrl] = useState("");
	const [description, setDescription] = useState("");
	const [localDescription, setLocalDescription, flushDescription] = useDebouncedInput(
		description,
		setDescription,
	);
	const [priceReais, setPriceReais] = useState(0);
	const [cashbackEnabled, setCashbackEnabled] = useState(false);
	const [cashback, setCashback] = useState(0);
	const [hoursWindow, setHoursWindow] = useState({
		availableFrom: null as string | null,
		availableUntil: null as string | null,
	});
	const [error, setError] = useState<string | null>(null);
	const [isUploadingImage, setIsUploadingImage] = useState(false);
	const [isSaving, setIsSaving] = useState(false);

	const { mutateAsync } = usePatchProductsByProductId();

	useEffect(() => {
		if (!product) {
			return;
		}
		setTitle(product.title);
		setImageUrl(product.imageUrl);
		setDescription(product.description);
		setPriceReais(Number(product.basePriceCents) / 100);
		setCashbackEnabled(product.cashbackPercentOverride !== null);
		setCashback(product.cashbackPercentOverride ?? 0);
		setHoursWindow({ availableFrom: product.availableFrom, availableUntil: product.availableUntil });
		setError(null);
	}, [product]);

	async function save() {
		if (!product) {
			return;
		}
		flushTitle();
		flushDescription();
		setError(null);
		setIsSaving(true);
		try {
			await mutateAsync({
				data: {
					...hoursWindow,
					basePriceCents: Math.round(priceReais * 100),
					cashbackPercentOverride: cashbackEnabled ? cashback : null,
					description: localDescription,
					imageUrl,
					title: localTitle,
				},
				productId: product.id,
			});
			await queryClient.invalidateQueries({ queryKey: getProductsQueryKey() });
			showToast(t("admin.products.edit.saved"), "positive");
			closeActiveModalHistory();
		} catch {
			setError(t("admin.products.edit.error"));
		} finally {
			setIsSaving(false);
		}
	}

	return (
		<Modal
			isOpen={product !== null}
			onClose={() => {
				onClose();
				void queryClient.invalidateQueries({ queryKey: getProductsQueryKey() });
			}}
			title={t("admin.products.edit.title")}
			urlKey="product-edit"
			urlState={product?.id}
		>
			<div className="space-y-4">
				<div className="grid gap-4 md:grid-cols-2">
					<Label>
						<span>
							{t("admin.products.create.title")} <RequiredMark />
						</span>
						<Input
							onBlur={flushTitle}
							onChange={event => setLocalTitle(event.currentTarget.value)}
							placeholder={t("admin.products.create.titlePlaceholder")}
							required
							value={localTitle}
						/>
					</Label>

					<Label>
						<span>{t("admin.products.create.image")}</span>
						<MediaUrlInput
							asset="product"
							onUploadError={() => setError(t("admin.products.create.uploadError"))}
							onUploadingChange={setIsUploadingImage}
							onValueChange={setImageUrl}
							uploadLabel={t("admin.products.create.imageUpload")}
							value={imageUrl}
						/>
					</Label>
				</div>

				<div className="grid gap-4 md:grid-cols-2">
					<div>
						<span className="font-medium text-sm">{t("admin.products.create.price")}</span>
						<NumericInput
							aria-label={t("admin.products.create.price")}
							decimalScale={2}
							decimalSeparator=","
							onValueChange={({ floatValue }) => setPriceReais(floatValue ?? 0)}
							placeholder="R$ 18,90"
							prefix="R$ "
							thousandSeparator="."
							value={priceReais}
						/>
					</div>

					{loyaltyEnabled && (
						<div className="space-y-2">
							{/* biome-ignore lint/a11y/noLabelWithoutControl: Checkbox is a custom control nested in the label. */}
							<label className="flex cursor-pointer items-center gap-2 font-medium text-sm">
								<Checkbox
									checked={cashbackEnabled}
									onChange={event => setCashbackEnabled(event.currentTarget.checked)}
								/>
								{t("admin.products.create.cashbackOverride")}
							</label>
							<NumericInput
								aria-label={t("admin.products.columns.cashback")}
								decimalScale={2}
								decimalSeparator=","
								disabled={!cashbackEnabled}
								onValueChange={({ floatValue }) => setCashback(floatValue ?? 0)}
								placeholder="5 %"
								suffix=" %"
								value={cashback}
							/>
						</div>
					)}
				</div>

				<div className="space-y-1">
					<span className="font-medium text-sm">{t("admin.availability.label")}</span>
					{/* Remount on product change so the masked inputs reset with the loaded values. */}
					<AvailabilityWindowInput
						key={product?.id}
						onChange={setHoursWindow}
						value={{
							availableFrom: product?.availableFrom ?? null,
							availableUntil: product?.availableUntil ?? null,
						}}
					/>
					<p className="text-muted-foreground text-xs">{t("admin.availability.description")}</p>
				</div>

				<Label>
					{t("admin.products.create.description")}
					<textarea
						className="flex min-h-24 w-full rounded border border-input bg-surface px-3 py-2 text-card-foreground text-sm transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
						onBlur={flushDescription}
						onChange={event => setLocalDescription(event.currentTarget.value)}
						placeholder={t("admin.products.create.descriptionPlaceholder")}
						value={localDescription}
					/>
				</Label>

				{product && <ProductOptionsEditor product={product} />}

				{error && <p className="text-destructive text-xs">{error}</p>}
				<ModalFooter className="gap-2">
					<Button
						disabled={isSaving}
						onClick={() => closeActiveModalHistory()}
						type="button"
						variant="outline"
					>
						{t("admin.products.edit.cancel")}
					</Button>
					<Button
						disabled={isSaving || isUploadingImage || !localTitle}
						onClick={() => void save()}
						type="button"
					>
						{isSaving ? t("admin.products.edit.saving") : t("admin.products.edit.save")}
					</Button>
				</ModalFooter>
			</div>
		</Modal>
	);
}
