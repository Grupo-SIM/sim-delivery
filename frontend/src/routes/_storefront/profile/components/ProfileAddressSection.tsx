import { useState } from "react";
import { useTranslation } from "react-i18next";
import { LuPlus } from "react-icons/lu";
import { AddressCard, AddressFormModal, type AddressValue, type SavedAddress } from "@/components/address";
import { Button } from "@/components/ui/button";

export type ProfileAddress = SavedAddress;

interface ProfileAddressSectionProps {
	addresses: ProfileAddress[];
	isSaving: boolean;
	onCreate: (address: AddressValue) => void;
	onDelete: (addressId: string) => void;
	onSetDefault: (addressId: string) => void;
	onUpdate: (addressId: string, address: AddressValue) => void;
}

export function ProfileAddressSection({
	addresses,
	isSaving,
	onCreate,
	onDelete,
	onSetDefault,
	onUpdate,
}: ProfileAddressSectionProps) {
	const { t } = useTranslation();
	const [modal, setModal] = useState<"create" | ProfileAddress | null>(null);
	const editing = typeof modal === "object" ? modal : null;

	function handleSubmit(value: AddressValue) {
		if (editing) onUpdate(editing.id, value);
		else onCreate(value);
		setModal(null);
	}

	return (
		<section className="space-y-4 rounded-xl border border-border bg-card text-card-foreground p-5">
			<div className="flex items-center justify-between gap-3">
				<h2 className="font-semibold text-lg">{t("store.account.profile.addresses")}</h2>
				<Button onClick={() => setModal("create")} size="sm" type="button">
					<LuPlus className="size-4" /> {t("store.account.profile.addAddress")}
				</Button>
			</div>
			{addresses.length === 0 ? (
				<p className="text-muted-foreground text-sm">{t("store.account.profile.noAddresses")}</p>
			) : (
				<div className="space-y-3">
					{addresses.map(address => (
						<AddressCard address={address} key={address.id} onDelete={onDelete} onEdit={setModal}>
							{!address.isDefault && (
								<Button
									className="mt-3"
									disabled={isSaving}
									onClick={() => onSetDefault(address.id)}
									size="sm"
									type="button"
									variant="outline"
								>
									{t("store.account.profile.setDefault")}
								</Button>
							)}
						</AddressCard>
					))}
				</div>
			)}
			<AddressFormModal
				address={editing}
				isOpen={modal !== null}
				isSaving={isSaving}
				onClose={() => setModal(null)}
				onSubmit={handleSubmit}
				urlKey={modal === "create" ? "profile-address-create" : "profile-address-edit"}
			/>
		</section>
	);
}
