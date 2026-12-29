import { useTranslation } from "react-i18next";
import { LuPlus } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/Skeleton";
import { useGetProductsByProductIdOptionGroups } from "@/lib/api";
import { UnitAdditionalOptionRow } from "./UnitAdditionalOptionRow";
import { UnitOptionRow } from "./UnitOptionRow";
import type { AdditionalOptionDraft, UnitOptionOverride } from "./unit-override-types";

export interface UnitOptionsDraft {
	additional: AdditionalOptionDraft[];
	excluded: string[];
	overrides: UnitOptionOverride[];
}

interface ProductUnitOptionsEditorProps {
	draft: UnitOptionsDraft;
	onChange: (draft: UnitOptionsDraft) => void;
	productId: string;
}

/** Per-unit view of a product's shared options: hide, rename, reprice, or add unit-only ones. */
export function ProductUnitOptionsEditor({ draft, onChange, productId }: ProductUnitOptionsEditorProps) {
	const { t } = useTranslation();
	const query = useGetProductsByProductIdOptionGroups(productId);

	if (query.isPending) return <Skeleton className="h-24 w-full" />;
	if (query.isError)
		return <p className="text-destructive text-xs">{t("admin.products.options.loadError")}</p>;
	if (query.data.length === 0) return null;

	function setOverride(optionId: string, patch: Pick<UnitOptionOverride, "name" | "priceDeltaCents">) {
		const current = draft.overrides.find(item => item.optionId === optionId);
		const next: UnitOptionOverride = {
			available: null,
			description: null,
			imageUrl: null,
			maxPerItem: null,
			sortOrder: null,
			...current,
			...patch,
			optionId,
		};
		const empty = Object.entries(next).every(([field, value]) => field === "optionId" || value === null);
		onChange({
			...draft,
			overrides: [...draft.overrides.filter(item => item.optionId !== optionId), ...(empty ? [] : [next])],
		});
	}

	function setHidden(optionId: string, hidden: boolean) {
		onChange({
			...draft,
			excluded: hidden ? [...draft.excluded, optionId] : draft.excluded.filter(id => id !== optionId),
		});
	}

	return (
		<div className="space-y-3 border-border border-t pt-4">
			<div>
				<h3 className="font-semibold">{t("admin.products.unitOverride.optionsTitle")}</h3>
				<p className="text-muted-foreground text-xs">{t("admin.products.unitOverride.optionsHint")}</p>
			</div>
			{query.data.map(group => (
				<section className="space-y-2" key={group.id}>
					<h4 className="font-medium text-sm">{group.name}</h4>
					{group.options.map(option => (
						<UnitOptionRow
							baseName={option.name}
							basePriceCents={Number(option.priceDeltaCents)}
							hidden={draft.excluded.includes(option.id)}
							key={option.id}
							onHiddenChange={hidden => setHidden(option.id, hidden)}
							onOverrideChange={patch => setOverride(option.id, patch)}
							override={draft.overrides.find(item => item.optionId === option.id)}
						/>
					))}
					{draft.additional
						.filter(option => option.groupId === group.id)
						.map(option => (
							<UnitAdditionalOptionRow
								key={option.key}
								onChange={next =>
									onChange({
										...draft,
										additional: draft.additional.map(item => (item.key === option.key ? next : item)),
									})
								}
								onRemove={() =>
									onChange({ ...draft, additional: draft.additional.filter(item => item.key !== option.key) })
								}
								option={option}
							/>
						))}
					<Button
						onClick={() =>
							onChange({
								...draft,
								additional: [
									...draft.additional,
									{
										available: true,
										description: "",
										groupId: group.id,
										imageUrl: null,
										key: crypto.randomUUID(),
										maxPerItem: null,
										name: "",
										priceDeltaCents: 0,
										sortOrder: 0,
									},
								],
							})
						}
						size="sm"
						type="button"
						variant="outline"
					>
						<LuPlus className="size-4" />
						{t("admin.products.unitOverride.addAdditional")}
					</Button>
				</section>
			))}
		</div>
	);
}
