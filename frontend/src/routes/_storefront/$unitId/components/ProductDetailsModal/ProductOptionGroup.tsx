import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { LuChevronDown } from "react-icons/lu";
import type { ProductFee } from "@/lib/platform-fees";
import type { SelectedOption } from "@/stores";
import { groupReferenceDelta, isGroupComplete } from "../product-options";
import { ProductOptionRow } from "./ProductOptionRow";
import type { OptionImagePreview, ProductOption, ProductOptionGroup as ProductOptionGroupType } from "./types";

interface ProductOptionGroupProps {
	basePriceCents: number;
	fees: ProductFee[];
	expanded: boolean;
	readOnly?: boolean;
	group: ProductOptionGroupType;
	onImagePreview: (preview: OptionImagePreview) => void;
	onQuantityChange: (option: ProductOption, quantity: number) => void;
	onToggleExpanded: () => void;
	options: SelectedOption[];
}

export function ProductOptionGroup({
	basePriceCents,
	fees,
	expanded,
	readOnly = false,
	group,
	onImagePreview,
	onQuantityChange,
	onToggleExpanded,
	options,
}: ProductOptionGroupProps) {
	const { t } = useTranslation();
	const sentinelRef = useRef<HTMLDivElement>(null);
	const [stuck, setStuck] = useState(false);

	useEffect(() => {
		const sentinel = sentinelRef.current;
		if (!sentinel) return;
		const observer = new IntersectionObserver(([entry]) => setStuck(!entry.isIntersecting));
		observer.observe(sentinel);
		return () => observer.disconnect();
	}, []);

	const groupSelected = options.filter(value => value.groupId === group.id);
	const groupQuantity = groupSelected.reduce((sum, value) => sum + value.quantity, 0);
	const complete = isGroupComplete(group, options);
	const collapsed = (readOnly || complete) && !expanded;
	const summary = readOnly ? group.options.map(option => option.name).join(", ") :
		group.maxSelect === 1
			? groupSelected[0]?.optionName
			: groupSelected
					.filter(value => value.quantity > 0)
					.map(value => `${value.quantity}x ${value.optionName}`)
					.join(", ");
	const selectedImageUrl =
		group.maxSelect === 1
			? group.options.find(option => option.id === groupSelected[0]?.optionId)?.imageUrl
			: null;
	const referenceDeltaCents = groupReferenceDelta(group);
	const priceRuleHint =
		group.priceRule === "average"
			? t("store.product.priceRuleAverage")
			: group.priceRule === "highest"
				? t("store.product.priceRuleHighest")
				: null;

	function chooseLabel() {
		const maxSelect = group.maxSelect == null ? null : Number(group.maxSelect);
		if (maxSelect == null) return t(group.required ? "store.product.chooseAtLeast" : "store.product.chooseAny");
		if (group.required && maxSelect === 1) return t("store.product.chooseExact", { count: 1 });
		if (!group.required) return t("store.product.chooseUpTo", { count: maxSelect });
		return t("store.product.chooseRange", { max: maxSelect, min: 1 });
	}

	return (
		<section className="relative min-w-0">
			<div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-px" ref={sentinelRef} />
			<button
				className={`sticky top-0 z-10 block w-full min-w-0 border border-border bg-muted px-3 py-2 text-left shadow-sm sm:px-4 sm:py-3 ${
					stuck ? "rounded-none" : collapsed ? "rounded-brand" : "rounded-t-brand"
				} ${readOnly || complete ? "cursor-pointer" : "cursor-default"}`}
				onClick={() => (readOnly || complete) && onToggleExpanded()}
				aria-expanded={!collapsed}
				aria-label={(readOnly || complete) ? `${t(collapsed ? "actions.expand" : "actions.minimize")}: ${group.name}` : undefined}
				type="button"
			>
				<div className="flex min-w-0 items-center justify-between gap-3">
					<div className="flex min-w-0 items-center gap-3">
						{collapsed && selectedImageUrl && (
							<img alt="" className="size-10 shrink-0 rounded object-cover" src={selectedImageUrl} />
						)}
						<h3 className="truncate font-semibold text-foreground">{group.name}</h3>
					</div>
					<div className="flex shrink-0 items-center gap-2">
						{!readOnly && (complete ? (
							<span className="font-bold text-muted-foreground" title={t("store.product.optional")}>
								✓
							</span>
						) : group.required ? (
							<span className="rounded bg-foreground px-2 py-1 font-semibold text-[10px] text-background uppercase">
								{t("store.product.required")}
							</span>
						 ) : null)}
						{(readOnly || complete) && (
							<LuChevronDown
								aria-hidden="true"
								className={`text-muted-foreground transition-transform ${collapsed ? "" : "rotate-180"}`}
							/>
						)}
					</div>
				</div>
				{(!readOnly || collapsed) && <p className="mt-1 line-clamp-2 break-words text-muted-foreground text-sm">{collapsed ? summary : chooseLabel()}</p>}
				{!collapsed && priceRuleHint && (
					<p className="mt-1 text-muted-foreground text-xs leading-snug">{priceRuleHint}</p>
				)}
				{!readOnly && group.maxSelect != null && (
					<p className="mt-2 font-medium text-muted-foreground text-xs">
						{t("store.product.selectionProgress", {
							count: groupQuantity,
							max: Number(group.maxSelect),
							selected: groupQuantity,
						})}
					</p>
				)}
			</button>
			<div
				aria-hidden={collapsed}
				className={`grid transition-[grid-template-rows] duration-300 ease-in-out ${collapsed ? "grid-rows-[0fr]" : "grid-rows-[1fr]"}`}
				inert={collapsed}
			>
				<div className="min-h-0 overflow-hidden">
					<div className="grid divide-y divide-border overflow-hidden rounded-b-brand border-x border-b border-border">
							{group.options.map(option => (
								<ProductOptionRow
									basePriceCents={basePriceCents}
									fees={fees}
									readOnly={readOnly}
									group={group}
									referenceDeltaCents={referenceDeltaCents}
									groupQuantity={groupQuantity}
									key={option.id}
									onImagePreview={onImagePreview}
									onQuantityChange={onQuantityChange}
									option={option}
									selected={readOnly ? undefined : options.find(value => value.optionId === option.id)}
								/>
							))}
					</div>
				</div>
			</div>
		</section>
	);
}
