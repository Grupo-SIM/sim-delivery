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

/** Create/edit submodal for a catalog neighborhood: name plus its base CEP. */
export function NeighborhoodFormModal({ city, onClose, state, target }: NeighborhoodFormModalProps) {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const { isPending: isCreating, mutateAsync: create } = usePostNeighborhoods();
	const { isPending: isUpdating, mutateAsync: update } = usePatchNeighborhoodsByNeighborhoodId();
	const [name, setName] = useState("");
	const [zipCode, setZipCode] = useState("");
	const [lookingUp, setLookingUp] = useState(false);
	const [cepError, setCepError] = useState(false);
	const [suggestingCep, setSuggestingCep] = useState(false);
	const editing = target && target !== "new" ? target : null;
	const isOpen = target !== null;

	useEffect(() => {
		setName(editing?.name ?? "");
		setZipCode(editing?.zipCode ?? "");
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
		if (zipCode || trimmed.length < 3) return;

		setSuggestingCep(true);
		try {
			const suggestion = await getNeighborhoodsZipCode({ name: trimmed });
			if (suggestion.zipCode) setZipCode(prev => prev || suggestion.zipCode!);
		} catch {
			// Leave the CEP blank; it can be typed manually.
		} finally {
			setSuggestingCep(false);
		}
	}

	async function save() {
		try {
			if (editing) {
				await update({ data: { name: name.trim(), zipCode }, neighborhoodId: editing.id });
			} else {
				await create({ data: { city: city ?? undefined, name: name.trim(), state: state ?? undefined, zipCode } });
			}
			await queryClient.invalidateQueries({ queryKey: getNeighborhoodsQueryKey() });
			showToast(t("admin.units.neighborhoods.saved"), "positive");
			onClose();
		} catch {
			void showAlert(t("admin.units.neighborhoods.saveError"));
		}
	}

	function discard() {
		setName(editing?.name ?? "");
		setZipCode(editing?.zipCode ?? "");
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
				<Label>
					<span>
						{t("admin.units.neighborhoods.zipCode")} <RequiredMark />
					</span>
					<MaskedInput
						autoComplete="postal-code"
						format="#####-###"
						inputMode="numeric"
						mask="_"
						name="zipCode"
						onValueChange={({ value: digits }) => {
							setZipCode(digits);
							if (digits.length === 8) void lookupCep(digits);
						}}
						placeholder="69900-000"
						value={zipCode}
					/>
					{(lookingUp || suggestingCep) && (
						<span className="text-muted-foreground text-xs">{t("admin.units.address.searching")}</span>
					)}
					{cepError && (
						<span className="text-destructive text-xs">{t("admin.units.address.cepNotFound")}</span>
					)}
				</Label>
				<ModalFooter className="gap-2">
					<Button onClick={discard} type="button" variant="outline">
						{t("admin.units.neighborhoods.discard")}
					</Button>
					<Button
						disabled={isCreating || isUpdating || !name.trim() || zipCode.length !== 8}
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
