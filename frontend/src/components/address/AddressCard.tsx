import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { LuPencil, LuTrash2 } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { cn } from "@/lib/utils";
import type { SavedAddress } from "./address-utils";

interface AddressCardProps<T extends SavedAddress> {
	address: T;
	children?: ReactNode;
	onDelete: (addressId: string) => void;
	onEdit: (address: T) => void;
	/** When set, the address text becomes a button that picks this address. */
	onSelect?: (address: T) => void;
}

export function AddressCard<T extends SavedAddress>({
	address,
	children,
	onDelete,
	onEdit,
	onSelect,
}: AddressCardProps<T>) {
	const { t } = useTranslation();
	const details = (
		<>
			<p className="font-medium">
				{address.addressLine}, {address.number}
			</p>
			<p className="text-muted-foreground text-sm">
				{[address.neighborhood, address.city, address.state].filter(Boolean).join(", ")}
			</p>
			{address.isDefault && (
				<span className="text-primary text-xs">{t("store.account.profile.defaultAddress")}</span>
			)}
		</>
	);

	return (
		<div
			className={cn("rounded-lg border border-border p-4", onSelect && "transition-colors hover:bg-muted")}
		>
			<div className="flex flex-wrap items-start justify-between gap-3">
				{onSelect ? (
					<button
						className="min-w-0 flex-1 cursor-pointer text-left"
						onClick={() => onSelect(address)}
						type="button"
					>
						{details}
					</button>
				) : (
					<div>{details}</div>
				)}
				<div className="flex gap-2">
					<Button
						aria-label={t("store.account.profile.editAddress")}
						onClick={() => onEdit(address)}
						size="icon"
						type="button"
						variant="outline"
					>
						<LuPencil className="size-4" />
					</Button>
					<ConfirmActionButton
						aria-label={t("store.account.profile.deleteAddress")}
						confirmation={t("store.account.profile.deleteConfirm")}
						confirmLabel={t("store.account.profile.deleteAddress")}
						idleIcon={<LuTrash2 className="size-4" />}
						onConfirm={() => onDelete(address.id)}
						size="icon"
						type="button"
						variant="outline"
					>
						<span className="sr-only">{t("store.account.profile.deleteAddress")}</span>
					</ConfirmActionButton>
				</div>
			</div>
			{children}
		</div>
	);
}
