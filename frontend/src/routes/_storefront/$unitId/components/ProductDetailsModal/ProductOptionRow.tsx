import type { KeyboardEvent, MouseEvent } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/Checkbox";
import type { SelectedOption } from "@/stores";
import { money } from "../types";
import type { OptionImagePreview, ProductOption, ProductOptionGroup } from "./types";
import { cdnSrcSet } from "@/lib/media-url";
import { displayedUnitPrice, type ProductFee } from "@/lib/platform-fees";

interface ProductOptionRowProps {
	basePriceCents: number;
	fees: ProductFee[];
	group: ProductOptionGroup;
	readOnly?: boolean;
	referenceDeltaCents: number;
	groupQuantity: number;
	onImagePreview: (preview: OptionImagePreview) => void;
	onQuantityChange: (option: ProductOption, quantity: number) => void;
	option: ProductOption;
	selected?: SelectedOption;
}

export function ProductOptionRow({
	basePriceCents,
	fees,
	group,
	readOnly = false,
	referenceDeltaCents,
	groupQuantity,
	onImagePreview,
	onQuantityChange,
	option,
	selected,
}: ProductOptionRowProps) {
	const extraCents =
		displayedUnitPrice(basePriceCents + Number(option.priceDeltaCents), fees) -
		displayedUnitPrice(basePriceCents + referenceDeltaCents, fees);
	const isToggle = group.maxSelect === 1 || !group.allowRepeatSelection;
	const atOptionLimit = !group.allowRepeatSelection && (selected?.quantity ?? 0) >= 1;
	const atGroupLimit =
		group.maxSelect != null && group.maxSelect !== 1 && groupQuantity >= Number(group.maxSelect);
	const atLimit = atOptionLimit || atGroupLimit;
	const rowDisabled = isToggle ? !selected && atLimit : atLimit;

	function selectFromRow() {
		if (readOnly || rowDisabled) return;
		onQuantityChange(option, isToggle ? (selected ? 0 : 1) : (selected?.quantity ?? 0) + 1);
	}

	function handleRowKeyDown(event: KeyboardEvent<HTMLDivElement>) {
		if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
		event.preventDefault();
		selectFromRow();
	}

	function stopAndChange(event: MouseEvent<HTMLButtonElement>, quantity: number) {
		event.stopPropagation();
		onQuantityChange(option, quantity);
	}

	return (
		<div
			aria-checked={!readOnly && isToggle ? Boolean(selected) : undefined}
			aria-disabled={readOnly ? undefined : rowDisabled}
			className={`flex min-w-0 items-center gap-2 px-2 py-2 transition-colors sm:gap-3 sm:px-4 sm:py-3 ${
				selected ? "bg-primary/5" : ""
			} ${readOnly ? "" : rowDisabled ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-muted/60"}`}
			onClick={readOnly ? undefined : selectFromRow}
			onKeyDown={readOnly ? undefined : handleRowKeyDown}
			role={readOnly ? undefined : isToggle ? "checkbox" : "button"}
			tabIndex={readOnly ? undefined : 0}
		>
			{option.imageUrl ? (
				<button
					aria-label={`Ampliar imagem de ${option.name}`}
					className="size-14 shrink-0 cursor-pointer overflow-hidden rounded border border-border"
					onClick={event => {
						event.stopPropagation();
						onImagePreview({ alt: option.name, imageUrl: option.imageUrl as string });
					}}
					type="button"
				>
					<img alt="" className="size-full object-cover" sizes="96px" src={option.imageUrl} srcSet={cdnSrcSet(option.imageUrl, [96, 192, 288])} />
				</button>
			) : null}
			<div className="flex min-w-0 flex-1 flex-col justify-center">
				<p className="font-medium text-foreground">{option.name}</p>
				{option.description && <p className="break-words text-muted-foreground text-sm">{option.description}</p>}
				{extraCents > 0 && <p className="text-muted-foreground text-sm">{`+ ${money.format(extraCents / 100)}`}</p>}
			</div>
			{!readOnly && (isToggle ? (
				<Checkbox
					checked={Boolean(selected)}
					disabled={!selected && atLimit}
					id={`option-${option.id}`}
					onChange={() => onQuantityChange(option, selected ? 0 : 1)}
					onClick={event => event.stopPropagation()}
					tabIndex={-1}
				/>
			) : (
				<div className="flex shrink-0 items-center gap-2">
					<Button
						disabled={!selected}
						onClick={event => stopAndChange(event, (selected?.quantity ?? 0) - 1)}
						size="sm"
						type="button"
						variant="outline"
					>
						−
					</Button>
					<span className="w-4 text-center">{selected?.quantity ?? 0}</span>
					<Button
						disabled={atLimit}
						onClick={event => stopAndChange(event, (selected?.quantity ?? 0) + 1)}
						size="sm"
						type="button"
						variant="outline"
					>
						+
					</Button>
				</div>
			))}
		</div>
	);
}
