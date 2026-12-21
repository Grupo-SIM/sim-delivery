import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Label, RequiredMark } from "@/components/ui/label";
import { MaskedInput } from "@/components/ui/MaskedInput";
import { Modal } from "@/components/ui/Modal";
import { ModalFooter } from "@/components/ui/ModalFooter";
import { TextField } from "@/components/ui/TextField";
import {
	getCepByCep,
	getNeighborhoodsZipCode,
	getNeighborhoodsQueryKey,
	type GetNeighborhoods200,
	usePatchNeighborhoodsByNeighborhoodId,
	usePostNeighborhoods,
} from "@/lib/api";
import { showAlert, showToast } from "@/stores";

type Neighborhood = GetNeighborhoods200[number];

interface NeighborhoodFormModalProps {
	/** City/state a new neighborhood is registered in (the unit's); null lets the server pick. */
	city: string | null;
	onClose: () => void;
	/** `"new"` creates; a neighborhood edits it; `null` keeps the modal closed. */
	state: string | null;
	target: Neighborhood | "new" | null;
}

/** Create/edit submodal for a catalog neighborhood: name plus the CEP range it covers. */
export function NeighborhoodFormModal({ city, onClose, state, target }: NeighborhoodFormModalProps) {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const { isPending: isCreating, mutateAsync: create } = usePostNeighborhoods();
	const { isPending: isUpdating, mutateAsync: update } = usePatchNeighborhoodsByNeighborhoodId();
	const [name, setName] = useState("");
	const [zipCodeStart, setZipCodeStart] = useState("");
	const [zipCodeEnd, setZipCodeEnd] = useState("");
	const [lookingUp, setLookingUp] = useState(false);
	const [cepError, setCepError] = useState(false);
	const [suggestingCep, setSuggestingCep] = useState(false);
	const editing = target && target !== "new" ? target : null;
	const isOpen = target !== null;

	useEffect(() => {
		setName(editing?.name ?? "");
		setZipCodeStart(editing?.zipCodeStart ?? "");
		setZipCodeEnd(editing?.zipCodeEnd ?? "");
		setCepError(false);
	}, [editing]);

	async function lookupCep(digits: string) {
		setCepError(false);
		setLookingUp(true);
		try {
			const found = await getCepByCep(digits);
			if (found.neighborhood) setName(prev => prev || found.neighborhood);
		} catch {
			setCepError(true);
		} finally {
			setLookingUp(false);
		}
	}

	/** Best-effort: fills the CEP from the typed name unless the user already typed one. */
	async function suggestZipCode(typedName: string) {
		const trimmed = typedName.trim();
		if (zipCodeStart || zipCodeEnd || trimmed.length < 3) return;

		setSuggestingCep(true);
		try {
			const suggestion = await getNeighborhoodsZipCode({ name: trimmed });
			if (suggestion.zipCode) {
				setZipCodeStart(prev => prev || suggestion.zipCode!);
				setZipCodeEnd(prev => prev || suggestion.zipCode!);
			}
		} catch {
			// Leave the CEP blank; it can be typed manually.
		} finally {
			setSuggestingCep(false);
		}
	}

	const rangeEmpty = zipCodeStart.length === 0 && zipCodeEnd.length === 0;
	const rangeComplete = zipCodeStart.length === 8 && zipCodeEnd.length === 8;
	const rangeInvalid = rangeComplete && zipCodeStart > zipCodeEnd;

	async function save() {
		try {
			if (editing) {
				await update({ data: { name: name.trim(), zipCodeEnd: zipCodeEnd || null, zipCodeStart: zipCodeStart || null }, neighborhoodId: editing.id });
			} else {
				await create({ data: { city: city ?? undefined, name: name.trim(), state: state ?? undefined, zipCodeEnd: zipCodeEnd || undefined, zipCodeStart: zipCodeStart || undefined } });
			}
			void queryClient.invalidateQueries({ queryKey: getNeighborhoodsQueryKey() });
			showToast(t("admin.units.neighborhoods.saved"), "positive");
			onClose();
		} catch {
			void showAlert(t("admin.units.neighborhoods.saveError"));
		}
	}

	function discard() {
		setName(editing?.name ?? "");
		setZipCodeStart(editing?.zipCodeStart ?? "");
		setZipCodeEnd(editing?.zipCodeEnd ?? "");
		onClose();
	}

	return (
		<Modal
			isOpen={isOpen}
			layer="submodal"
			maxWidth="480px"
			onClose={discard}
			title={editing ? t("admin.units.neighborhoods.editTitle") : t("admin.units.neighborhoods.newTitle")}
			urlKey="neighborhood-form"
			urlState={editing?.id ?? "new"}
		>
			<div className="space-y-4">
				<TextField
					label={
						<span>
							{t("admin.units.neighborhoods.name")} <RequiredMark />
						</span>
					}
					name="neighborhood"
					onBlur={event => void suggestZipCode(event.currentTarget.value)}
					onValueChange={setName}
					placeholder={t("admin.units.neighborhoods.namePlaceholder")}
					value={name}
				/>
				<div className="grid grid-cols-2 gap-3">
					<Label>
						<span>
							{t("admin.units.neighborhoods.zipCodeStart")}
						</span>
						<MaskedInput
							autoComplete="postal-code"
							format="#####-###"
							inputMode="numeric"
							mask="_"
							name="zipCodeStart"
							onValueChange={({ value: digits }) => {
								setZipCodeStart(digits);
								if (digits.length === 8) void lookupCep(digits);
							}}
							placeholder="69900-000"
							value={zipCodeStart}
						/>
					</Label>
					<Label>
						<span>
							{t("admin.units.neighborhoods.zipCodeEnd")}
						</span>
						<MaskedInput
							autoComplete="off"
							format="#####-###"
							inputMode="numeric"
							mask="_"
							name="zipCodeEnd"
							onValueChange={({ value: digits }) => setZipCodeEnd(digits)}
							placeholder="69900-999"
							value={zipCodeEnd}
						/>
					</Label>
				</div>
				{(lookingUp || suggestingCep) && (
					<span className="text-muted-foreground text-xs">{t("admin.units.address.searching")}</span>
				)}
				{cepError && <span className="text-destructive text-xs">{t("admin.units.address.cepNotFound")}</span>}
				{rangeInvalid && (
					<span className="text-destructive text-xs">{t("admin.units.neighborhoods.zipCodeRangeInvalid")}</span>
				)}
				<ModalFooter className="gap-2">
					<Button onClick={discard} type="button" variant="outline">
						{t("admin.units.neighborhoods.discard")}
					</Button>
					<Button
						disabled={isCreating || isUpdating || !name.trim() || !(rangeEmpty || rangeComplete) || rangeInvalid}
						onClick={save}
						type="button"
					>
						{t("admin.units.neighborhoods.save")}
					</Button>
				</ModalFooter>
			</div>
		</Modal>
	);
}
