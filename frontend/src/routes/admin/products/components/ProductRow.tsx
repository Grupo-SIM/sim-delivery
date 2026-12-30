import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
	LuClipboardList,
	LuListChecks,
	LuPause,
	LuPencil,
	LuPlay,
	LuStore,
	LuTags,
	LuTrash2,
} from "react-icons/lu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { Tooltip } from "@/components/ui/Tooltip";
import { useAdminUnitScope } from "@/hooks/use-admin-unit-scope";
import { useCompanyLoyaltyEnabled } from "@/hooks/use-company-loyalty";
import {
	type GetUnitsByUnitIdProducts200,
	getProductsByProductIdOptionGroupsQueryOptions,
	getProductsQueryKey,
	useDeleteProductsByProductId,
	useGetCategories,
	useGetTags,
	usePatchProductsByProductIdAvailability,
} from "@/lib/api";
import { showAlert, showToast } from "@/stores";
import { ProductEditModal } from "./ProductEditModal";
import { ProductOptionAvailabilityModal } from "./ProductOptionAvailabilityModal";
import { ProductRecipeModal } from "./ProductRecipeModal";
import { ProductTaxonomyModal } from "./ProductTaxonomyModal";
import { ProductUnitOverrideModal } from "./ProductUnitOverrideModal";
import { ProductUnitsModal } from "./ProductUnitsModal";
import type { Product } from "./types";

interface ProductRowProps {
	canManage: boolean;
	canToggleAvailability: boolean;
	product: Product;
	selectedUnitId: string | null;
	unitProduct?: GetUnitsByUnitIdProducts200[number];
}

const money = new Intl.NumberFormat("pt-BR", { currency: "BRL", style: "currency" });

export function ProductRow({
	canManage,
	canToggleAvailability,
	product,
	selectedUnitId,
	unitProduct,
}: ProductRowProps) {
	const { t } = useTranslation();
	const loyaltyEnabled = useCompanyLoyaltyEnabled();
	const queryClient = useQueryClient();
	const [editing, setEditing] = useState(false);
	const [managingUnits, setManagingUnits] = useState(false);
	const [managingTaxonomy, setManagingTaxonomy] = useState(false);
	const [managingRecipe, setManagingRecipe] = useState(false);
	const [pausingOptions, setPausingOptions] = useState(false);
	const [overriding, setOverriding] = useState(false);
	const { units } = useAdminUnitScope();
	const unitName = units.find(unit => unit.id === selectedUnitId)?.name ?? "";
	const categoriesQuery = useGetCategories();
	const tagsQuery = useGetTags();
	const unitMode = Boolean(selectedUnitId && unitProduct);
	const priceOverridden = unitMode && unitProduct?.priceCentsOverride != null;
	const effectivePriceCents = priceOverridden
		? Number(unitProduct!.priceCentsOverride)
		: Number(product.basePriceCents);
	const cashbackOverridden = unitMode && unitProduct?.cashbackPercentOverride != null;
	const effectiveCashback = cashbackOverridden
		? unitProduct!.cashbackPercentOverride
		: product.cashbackPercentOverride;
	const categoriesOverridden = unitMode && unitProduct?.categoriesOverridden;
	const categories = categoriesOverridden
		? (categoriesQuery.data ?? [])
				.filter(category => unitProduct!.categoryIds.includes(category.id))
				.map(category => ({ id: category.id, name: category.name }))
		: product.categories;
	const tagsOverridden = unitMode && unitProduct?.tagsOverridden;
	const tags = tagsOverridden
		? (tagsQuery.data ?? []).filter(tag => unitProduct!.tagIds.includes(tag.id))
		: product.tags;
	const remove = useDeleteProductsByProductId();
	const updateAvailability = usePatchProductsByProductIdAvailability();
	const selectedUnitAvailability = selectedUnitId
		? product.unitAvailability.find(unit => unit.unitId === selectedUnitId)
		: null;
	const shouldPause = selectedUnitId
		? selectedUnitAvailability?.available === true
		: product.unitAvailability.length > 0 && product.unitAvailability.every(unit => unit.available);

	function del() {
		remove.mutate(
			{ productId: product.id },
			{
				onError: () => void showAlert(t("admin.products.row.deleteError")),
				onSuccess: () => {
					void queryClient.invalidateQueries({ queryKey: getProductsQueryKey() });
					showToast(t("admin.products.row.deleteSuccess"), "positive");
				},
			},
		);
	}

	function prefetchOptionGroups() {
		void queryClient.prefetchQuery(getProductsByProductIdOptionGroupsQueryOptions(product.id));
	}

	function toggleAvailability() {
		const available = !shouldPause;
		updateAvailability.mutate(
			{ data: { available, ...(selectedUnitId ? { unitId: selectedUnitId } : {}) }, productId: product.id },
			{
				onError: () => void showAlert(t("admin.products.availability.error")),
				onSuccess: () => {
					void queryClient.invalidateQueries({ queryKey: getProductsQueryKey() });
					showToast(
						t(
							available
								? "admin.products.availability.resumeSuccess"
								: "admin.products.availability.pauseSuccess",
							{
								title: product.title,
							},
						),
						"positive",
					);
				},
			},
		);
	}

	return (
		<>
			<tr className="border-border/60 border-b last:border-0">
				<td className="min-w-56 px-4 py-3">
					<div className="flex items-center gap-3">
						{product.imageUrl && (
							<img
								alt=""
								className="h-12 w-12 shrink-0 rounded border border-border object-cover"
								src={product.imageUrl}
							/>
						)}
						<div className="min-w-0">
							<p className="font-medium">{product.title}</p>
							<p className="line-clamp-1 text-muted-foreground text-xs">{product.description}</p>
						</div>
					</div>
				</td>
				<td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
					{effectivePriceCents === 0 ? "—" : money.format(effectivePriceCents / 100)}
					{priceOverridden && (
						<Badge className="ml-2" tone="neutral">
							{t("admin.products.unitOverride.customized")}
						</Badge>
					)}
				</td>
				{loyaltyEnabled && (
					<td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
						{effectiveCashback === null
							? t("admin.products.row.unitDefault")
							: t("admin.products.row.cashbackPercent", { value: effectiveCashback })}
						{cashbackOverridden && (
							<Badge className="ml-2" tone="neutral">
								{t("admin.products.unitOverride.customized")}
							</Badge>
						)}
					</td>
				)}
				<td className="px-4 py-3 text-center text-muted-foreground">{Number(product.optionGroupCount)}</td>
				<td className="px-4 py-3">
					<div className="flex max-w-56 flex-wrap gap-1">
						{categories.length === 0 ? (
							<span className="text-muted-foreground text-xs">{t("admin.products.row.none")}</span>
						) : (
							categories.map(category => (
								<Badge key={category.id} tone="neutral">
									{category.name}
								</Badge>
							))
						)}
						{categoriesOverridden && (
							<Badge tone="neutral">{t("admin.products.unitOverride.customized")}</Badge>
						)}
					</div>
				</td>
				<td className="px-4 py-3">
					<div className="flex max-w-56 flex-wrap gap-1">
						{tags.length === 0 ? (
							<span className="text-muted-foreground text-xs">{t("admin.products.row.none")}</span>
						) : (
							tags.map(tag => (
								<Badge key={tag.id} style={{ borderColor: tag.color, color: tag.color }}>
									{tag.name}
								</Badge>
							))
						)}
						{tagsOverridden && <Badge tone="neutral">{t("admin.products.unitOverride.customized")}</Badge>}
					</div>
				</td>
				{(canManage ||
					(canToggleAvailability &&
						(selectedUnitId
							? selectedUnitAvailability !== undefined
							: product.unitAvailability.length > 0))) && (
					<td className="whitespace-nowrap px-4 py-3 text-right">
						<div className="flex justify-end gap-2">
							{canToggleAvailability && Number(product.optionGroupCount) > 0 && (
								<Tooltip content={t("admin.products.options.availabilityAction")}>
									<Button
										aria-label={t("admin.products.options.availabilityAction")}
										onClick={() => setPausingOptions(true)}
										size="icon"
										type="button"
										variant="outline"
									>
										<LuListChecks className="h-4 w-4" />
									</Button>
								</Tooltip>
							)}
							{canToggleAvailability &&
								(selectedUnitId
									? selectedUnitAvailability !== undefined
									: product.unitAvailability.length > 0) && (
									<Tooltip
										content={t(
											shouldPause
												? "admin.products.availability.pauseAction"
												: "admin.products.availability.resumeAction",
										)}
									>
										<Button
											aria-label={t(
												shouldPause
													? "admin.products.availability.pauseAction"
													: "admin.products.availability.resumeAction",
											)}
											disabled={updateAvailability.isPending}
											onClick={toggleAvailability}
											size="icon"
											type="button"
											variant="outline"
										>
											{shouldPause ? <LuPause className="h-4 w-4" /> : <LuPlay className="h-4 w-4" />}
										</Button>
									</Tooltip>
								)}
							{canManage && (
								<>
									<Tooltip content={t("admin.products.edit.action")}>
										<Button
											aria-label={t("admin.products.edit.action")}
											onClick={() => (unitMode ? setOverriding(true) : setEditing(true))}
											onFocus={prefetchOptionGroups}
											onPointerEnter={prefetchOptionGroups}
											size="icon"
											type="button"
											variant="outline"
										>
											<LuPencil className="h-4 w-4" />
										</Button>
									</Tooltip>
									<Tooltip content={t("admin.products.units.action")}>
										<Button
											aria-label={t("admin.products.units.action")}
											onClick={() => setManagingUnits(true)}
											size="icon"
											type="button"
											variant="outline"
										>
											<LuStore className="h-4 w-4" />
										</Button>
									</Tooltip>
									<Tooltip content={t("admin.products.recipe.action")}>
										<Button
											aria-label={t("admin.products.recipe.action")}
											onClick={() => setManagingRecipe(true)}
											size="icon"
											type="button"
											variant="outline"
										>
											<LuClipboardList className="h-4 w-4" />
										</Button>
									</Tooltip>
									<Tooltip content={t("admin.products.taxonomy.action")}>
										<Button
											aria-label={t("admin.products.taxonomy.action")}
											onClick={() => setManagingTaxonomy(true)}
											size="icon"
											type="button"
											variant="outline"
										>
											<LuTags className="h-4 w-4" />
										</Button>
									</Tooltip>
									<ConfirmActionButton
										aria-label={t("admin.products.row.delete")}
										confirmation={t("admin.products.row.deleteConfirm")}
										confirmLabel={t("admin.products.row.delete")}
										disabled={remove.isPending}
										idleIcon={<LuTrash2 className="h-4 w-4" />}
										onConfirm={del}
										size="icon"
										type="button"
										variant="outline"
									>
										{null}
									</ConfirmActionButton>
								</>
							)}
						</div>
					</td>
				)}
			</tr>
			{canToggleAvailability && (
				<ProductOptionAvailabilityModal
					onClose={() => setPausingOptions(false)}
					product={pausingOptions ? product : null}
					unitId={selectedUnitId}
				/>
			)}
			{canManage && (
				<>
					{selectedUnitId && unitProduct && (
						<ProductUnitOverrideModal
							onClose={() => setOverriding(false)}
							open={overriding}
							product={product}
							unitId={selectedUnitId}
							unitName={unitName}
							unitProduct={unitProduct}
						/>
					)}
					<ProductEditModal onClose={() => setEditing(false)} product={editing ? product : null} />
					<ProductRecipeModal
						onClose={() => setManagingRecipe(false)}
						product={managingRecipe ? product : null}
					/>
					<ProductUnitsModal
						onClose={() => setManagingUnits(false)}
						product={managingUnits ? product : null}
					/>
					<ProductTaxonomyModal
						onClose={() => setManagingTaxonomy(false)}
						product={managingTaxonomy ? product : null}
						unitId={selectedUnitId}
						unitProduct={unitProduct}
					/>
				</>
			)}
		</>
	);
}
