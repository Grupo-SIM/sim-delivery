import { useState } from "react";
import { useTranslation } from "react-i18next";
import { LuCopy } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { Modal } from "@/components/ui/Modal";
import { ModalFooter } from "@/components/ui/ModalFooter";
import { closeActiveModalHistory } from "@/hooks/use-modal-history";
import { useGetProducts, useGetProductsByProductIdOptionGroups } from "@/lib/api";
import type { ProductOptionActions } from "./use-product-option-actions";

interface CopyOptionGroupModalProps {
	actions: ProductOptionActions;
	productId: string;
}

export function CopyOptionGroupModal({ actions, productId }: CopyOptionGroupModalProps) {
	const { t } = useTranslation();
	const [isOpen, setIsOpen] = useState(false);
	const [sourceProductId, setSourceProductId] = useState("");
	const [sourceGroupId, setSourceGroupId] = useState("");
	const productsQuery = useGetProducts({ query: { enabled: isOpen } });
	const groupsQuery = useGetProductsByProductIdOptionGroups(
		isOpen && sourceProductId ? sourceProductId : undefined,
	);
	const productOptions = (productsQuery.data ?? [])
		.filter(product => product.id !== productId)
		.map(product => ({ label: product.title, value: product.id }));
	const groups = groupsQuery.data ?? [];

	function open() {
		setSourceProductId("");
		setSourceGroupId("");
		setIsOpen(true);
	}
	async function copy() {
		if (!sourceProductId || !sourceGroupId) return;
		if (await actions.copyGroup(sourceProductId, sourceGroupId)) closeActiveModalHistory();
	}

	return (
		<>
			<Button onClick={open} type="button" variant="outline">
				<LuCopy className="h-4 w-4" />
				{t("admin.products.options.copyAction")}
			</Button>
			<Modal
				isOpen={isOpen}
				maxWidth="480px"
				onClose={() => setIsOpen(false)}
				title={t("admin.products.options.copyTitle")}
				urlKey="product-option-group-copy"
			>
				<div className="space-y-4">
					<p className="text-muted-foreground text-sm">{t("admin.products.options.copyHint")}</p>
					<div className="space-y-1">
						<span className="font-medium text-sm">{t("admin.products.options.copyProduct")}</span>
						<CustomSelect
							ariaLabel={t("admin.products.options.copyProduct")}
							onChange={value => {
								setSourceProductId(value);
								setSourceGroupId("");
							}}
							options={productOptions}
							placeholder={t("admin.products.options.copyProductPlaceholder")}
							searchable
							searchPlaceholder={t("admin.products.options.copySearch")}
							value={sourceProductId}
						/>
					</div>
					{sourceProductId && (
						<div className="space-y-1">
							<span className="font-medium text-sm">{t("admin.products.options.copyGroup")}</span>
							{groupsQuery.isPending ? (
								<div className="h-10 animate-pulse rounded-md bg-muted" />
							) : groups.length === 0 ? (
								<p className="text-muted-foreground text-sm">{t("admin.products.options.copyEmpty")}</p>
							) : (
								<CustomSelect
									ariaLabel={t("admin.products.options.copyGroup")}
									onChange={setSourceGroupId}
									options={groups.map(group => ({
										label: `${group.name} (${t("admin.products.options.optionCount", { count: group.options.length })})`,
										value: group.id,
									}))}
									placeholder={t("admin.products.options.copyGroupPlaceholder")}
									value={sourceGroupId}
								/>
							)}
						</div>
					)}
					<ModalFooter className="gap-2">
						<Button onClick={() => closeActiveModalHistory()} type="button" variant="outline">
							{t("admin.products.edit.cancel")}
						</Button>
						<Button disabled={actions.isSaving || !sourceGroupId} onClick={() => void copy()} type="button">
							{t("admin.products.options.copyConfirm")}
						</Button>
					</ModalFooter>
				</div>
			</Modal>
		</>
	);
}
