import { useTranslation } from "react-i18next";
import { ModalFooter } from "@/components/ui/ModalFooter";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/Modal";
import { AddressForm, type AddressValue } from "./AddressForm";
import { type SavedAddress, toAddressValue } from "./address-utils";

interface AddressFormModalProps {
	/** Address being edited; omit to create a new one. */
	address?: SavedAddress | null;
	isOpen: boolean;
	isSaving: boolean;
	isSubmodal?: boolean;
	onClose: () => void;
	onSubmit: (address: AddressValue) => void;
	urlKey?: string;
}

export function AddressFormModal({
	address,
	isOpen,
	isSaving,
	isSubmodal = false,
	onClose,
	onSubmit,
	urlKey,
}: AddressFormModalProps) {
	const { t } = useTranslation();
	const editing = Boolean(address);

	return (
		<Modal
			isOpen={isOpen}
			layer={isSubmodal ? "submodal" : "modal"}
			maxWidth="640px"
			onClose={onClose}
			title={editing ? t("store.account.profile.editAddress") : t("store.checkout.address.addTitle")}
			urlKey={urlKey ?? (editing ? "address-edit" : "address-create")}
			urlState={address?.id}
		>
			<AddressForm
				disabled={isSaving}
				footer={({ canSubmit, isSubmitting }) => (
					<ModalFooter className="justify-between">
						<Button disabled={isSubmitting} onClick={onClose} type="button" variant="outline">
							{t("common.cancel", { defaultValue: "Cancelar" })}
						</Button>
						<Button disabled={!canSubmit || isSubmitting} type="submit">
							{t("store.checkout.address.save")}
						</Button>
					</ModalFooter>
				)}
				initialValue={address ? toAddressValue(address) : undefined}
				key={address?.id ?? "create"}
				onSubmit={onSubmit}
			/>
		</Modal>
	);
}
