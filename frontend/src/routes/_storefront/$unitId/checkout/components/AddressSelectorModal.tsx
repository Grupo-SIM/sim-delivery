import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { AddressCard } from "@/components/address";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/Modal";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import type { PostCustomersMe200 } from "@/lib/api";

type Address = PostCustomersMe200["addresses"][number];

interface AddressSelectorModalProps {
	addresses: Address[];
	isOpen: boolean;
	onClose: () => void;
	onCreate: () => void;
	onDelete: (addressId: string) => void;
	onEdit: (address: Address) => void;
	onSelect: (address: Address) => void;
}

export function AddressSelectorModal({
	addresses,
	isOpen,
	onClose,
	onCreate,
	onDelete,
	onEdit,
	onSelect,
}: AddressSelectorModalProps) {
	const { t } = useTranslation();
	const [search, setSearch] = useDebouncedInput("", () => undefined);

	const visibleAddresses = useMemo(() => {
		const term = search.trim().toLocaleLowerCase();
		if (!term) return addresses;
		return addresses.filter(address =>
			[
				address.addressLine,
				address.number,
				address.neighborhood,
				address.city,
				address.state,
				address.zipCode,
			]
				.filter(Boolean)
				.join(" ")
				.toLocaleLowerCase()
				.includes(term),
		);
	}, [addresses, search]);

	function handleClose() {
		setSearch("");
		onClose();
	}

	return (
		<Modal
			isOpen={isOpen}
			maxWidth="640px"
			onClose={handleClose}
			title={t("store.checkout.address.selectTitle")}
			urlKey="address-select"
		>
			<div className="space-y-4">
				<Input
					onChange={event => setSearch(event.currentTarget.value)}
					placeholder={t("store.checkout.address.searchPlaceholder")}
					value={search}
				/>
				<div className="space-y-2">
					{visibleAddresses.map(address => (
						<AddressCard
							address={address}
							key={address.id}
							onDelete={onDelete}
							onEdit={onEdit}
							onSelect={onSelect}
						/>
					))}
					{visibleAddresses.length === 0 && (
						<p className="text-muted-foreground text-sm">{t("store.checkout.address.noResults")}</p>
					)}
				</div>
				<Button onClick={onCreate} type="button" variant="outline">
					{t("store.checkout.address.add")}
				</Button>
			</div>
		</Modal>
	);
}
