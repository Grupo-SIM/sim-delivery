import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { LuPause, LuPlay } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/Modal";
import { ScrollArea } from "@/components/ui/ScrollArea";
import { Skeleton } from "@/components/ui/Skeleton";
import { Tooltip } from "@/components/ui/Tooltip";
import {
	getProductsByProductIdOptionGroupsQueryKey,
	getUnitsByUnitIdProductsQueryKey,
	useGetProductsByProductIdOptionGroups,
	usePatchProductsByProductIdOptionsByOptionIdAvailability,
} from "@/lib/api";
import { showAlert, showToast } from "@/stores";
import type { Product } from "./types";

interface ProductOptionAvailabilityModalProps {
	onClose: () => void;
	product: Product | null;
	/** Scopes the pause to one unit; null pauses the option everywhere. */
	unitId: string | null;
}

/** Lets staff pause or resume individual customizations (e.g. a pizza flavor that ran out). */
export function ProductOptionAvailabilityModal({
	onClose,
	product,
	unitId,
}: ProductOptionAvailabilityModalProps) {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const params = unitId ? { unitId } : undefined;
	const query = useGetProductsByProductIdOptionGroups(product?.id, params);
	const updateAvailability = usePatchProductsByProductIdOptionsByOptionIdAvailability();

	function toggle(optionId: string, name: string, available: boolean) {
		if (!product) return;
		updateAvailability.mutate(
			{
				data: { available, ...(unitId ? { unitId } : {}) },
				// Size options use ids like "size-option/<uuid>"; the generated URL doesn't encode the slash.
				optionId: encodeURIComponent(optionId),
				productId: product.id,
			},
			{
				onError: () => void showAlert(t("admin.products.options.availabilityError")),
				onSuccess: () => {
					void queryClient.invalidateQueries({
						queryKey: getProductsByProductIdOptionGroupsQueryKey(product.id),
					});
					// The unit edition sends back every change of the unit: an old copy would undo this one.
					if (unitId)
						void queryClient.invalidateQueries({ queryKey: getUnitsByUnitIdProductsQueryKey(unitId) });
					showToast(
						t(available ? "admin.products.options.resumeSuccess" : "admin.products.options.pauseSuccess", {
							name,
						}),
						"positive",
					);
				},
			},
		);
	}

	const groups = query.data?.filter(group => group.options.length > 0) ?? [];

	return (
		<Modal
			isOpen={product !== null}
			maxWidth="560px"
			onClose={onClose}
			title={t("admin.products.options.availabilityTitle")}
			urlKey="product-option-availability"
			urlState={product?.id}
		>
			<div className="space-y-4">
				{unitId && (
					<p className="text-muted-foreground text-xs">{t("admin.products.options.availabilityUnitHint")}</p>
				)}
				{query.isPending ? (
					<div className="space-y-2">
						<Skeleton className="h-10 w-full" />
						<Skeleton className="h-10 w-full" />
						<Skeleton className="h-10 w-full" />
					</div>
				) : query.isError ? (
					<p className="text-destructive text-xs">{t("admin.products.options.loadError")}</p>
				) : groups.length === 0 ? (
					<p className="text-muted-foreground text-sm">{t("admin.products.options.availabilityEmpty")}</p>
				) : (
					<ScrollArea className="max-h-96 space-y-4 overflow-y-auto">
						{groups.map(group => (
							<section className="space-y-2" key={group.id}>
								<h3 className="font-medium text-sm">{group.name}</h3>
								{group.options.map(option => (
									<div
										className="flex items-center gap-3 rounded border border-border bg-muted/20 p-2"
										key={option.id}
									>
										<span
											aria-hidden
											className={`size-2 shrink-0 rounded-full ${option.available ? "bg-primary" : "bg-muted-foreground"}`}
										/>
										<div className="min-w-0 flex-1">
											<p className="truncate text-sm">{option.name}</p>
											<p className="text-muted-foreground text-xs">
												{option.available
													? t("admin.products.options.available")
													: t("admin.products.options.unavailable")}
											</p>
										</div>
										<Tooltip
											content={t(
												option.available ? "admin.products.options.pause" : "admin.products.options.resume",
											)}
										>
											<Button
												aria-label={t(
													option.available ? "admin.products.options.pause" : "admin.products.options.resume",
												)}
												disabled={updateAvailability.isPending}
												onClick={() => toggle(option.id, option.name, !option.available)}
												size="icon"
												type="button"
												variant="outline"
											>
												{option.available ? <LuPause className="size-4" /> : <LuPlay className="size-4" />}
											</Button>
										</Tooltip>
									</div>
								))}
							</section>
						))}
					</ScrollArea>
				)}
			</div>
		</Modal>
	);
}
