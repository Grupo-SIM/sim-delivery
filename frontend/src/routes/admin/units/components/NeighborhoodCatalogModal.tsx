import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { LuPencil, LuPlus, LuTrash2 } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { EmptyState } from "@/components/ui/EmptyState";
import { Modal } from "@/components/ui/Modal";
import { ModalFooter } from "@/components/ui/ModalFooter";
import { Skeleton } from "@/components/ui/Skeleton";
import { Tooltip } from "@/components/ui/Tooltip";
import {
	type GetNeighborhoods200,
	getNeighborhoodsQueryKey,
	useDeleteNeighborhoodsByNeighborhoodId,
	useGetNeighborhoods,
} from "@/lib/api";
import { showAlert, showToast } from "@/stores";
import { NeighborhoodFormModal } from "./NeighborhoodFormModal";

function formatZipCode(zipCode: string) {
	return `${zipCode.slice(0, 5)}-${zipCode.slice(5)}`;
}

type Neighborhood = GetNeighborhoods200[number];

interface NeighborhoodCatalogModalProps {
	city: string | null;
	isOpen: boolean;
	onClose: () => void;
	state: string | null;
}

/** Shared neighborhood catalog of the unit's city (name + base CEP). Fees and times are set per unit. */
export function NeighborhoodCatalogModal({ city, isOpen, onClose, state }: NeighborhoodCatalogModalProps) {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const { data: allNeighborhoods, isPending } = useGetNeighborhoods({ query: { enabled: isOpen } });
	const data = allNeighborhoods?.filter(item => item.city === city && item.state === state);
	const { mutateAsync: remove } = useDeleteNeighborhoodsByNeighborhoodId();
	const [target, setTarget] = useState<Neighborhood | "new" | null>(null);

	async function removeNeighborhood(neighborhood: Neighborhood) {
		try {
			await remove({ neighborhoodId: neighborhood.id });
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: getNeighborhoodsQueryKey() }),
				queryClient.invalidateQueries({
						predicate: query => {
							const key = query.queryKey[0];
							return typeof key === "object" && key !== null && "url" in key && String(key.url).includes("/neighborhoods") && String(key.url).startsWith("/units/");
						},
					}),
			]);
			showToast(t("admin.units.neighborhoods.removed"), "positive");
		} catch {
			void showAlert(t("admin.units.neighborhoods.removeError"));
		}
	}

	return (
		<Modal
			isOpen={isOpen}
			layer="submodal"
			onClose={onClose}
			title={t("admin.units.neighborhoods.catalogTitle")}
			urlKey="neighborhood-catalog"
		>
			<div className="space-y-4">
				<p className="text-muted-foreground text-sm">{t("admin.units.neighborhoods.catalogDescription")}</p>
				{isPending ? (
					<div className="space-y-2">
						{[0, 1, 2, 3].map(key => (
							<Skeleton className="h-12 w-full" key={key} />
						))}
					</div>
				) : data && data.length > 0 ? (
					<ul className="divide-y divide-border rounded-md border border-border">
						{data.map(neighborhood => (
							<li className="flex items-center justify-between gap-3 px-3 py-2" key={neighborhood.id}>
								<div className="min-w-0">
									<p className="truncate font-medium text-sm">{neighborhood.name}</p>
									{neighborhood.zipCodeStart && neighborhood.zipCodeEnd && (
										<p className="text-muted-foreground text-xs">
											{t("admin.units.neighborhoods.zipCodeRangeValue", {
												end: formatZipCode(neighborhood.zipCodeEnd),
												start: formatZipCode(neighborhood.zipCodeStart),
											})}
										</p>
									)}
								</div>
								<div className="flex shrink-0 gap-2">
									<Tooltip content={t("admin.units.neighborhoods.edit")}>
										<Button
											aria-label={t("admin.units.neighborhoods.edit")}
											onClick={() => setTarget(neighborhood)}
											size="icon"
											type="button"
											variant="outline"
										>
											<LuPencil className="h-4 w-4" />
										</Button>
									</Tooltip>
									<ConfirmActionButton
										aria-label={t("admin.units.neighborhoods.remove")}
										confirmation={t("admin.units.neighborhoods.removeConfirmation")}
										confirmLabel={t("admin.units.neighborhoods.removeConfirm")}
										onConfirm={() => void removeNeighborhood(neighborhood)}
										size="icon"
										tooltip={t("admin.units.neighborhoods.remove")}
										type="button"
										variant="outline"
									>
										<LuTrash2 className="h-4 w-4" />
									</ConfirmActionButton>
								</div>
							</li>
						))}
					</ul>
				) : (
					<EmptyState title={t("admin.units.neighborhoods.empty")} />
				)}
				<ModalFooter>
					<Button onClick={() => setTarget("new")} type="button" variant="outline">
						<LuPlus className="h-4 w-4" />
						{t("admin.units.neighborhoods.add")}
					</Button>
				</ModalFooter>
			</div>
			<NeighborhoodFormModal city={city} onClose={() => setTarget(null)} state={state} target={target} />
		</Modal>
	);
}
