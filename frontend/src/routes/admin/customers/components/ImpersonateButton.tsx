import { useState } from "react";
import { useTranslation } from "react-i18next";
import { LuUserCheck } from "react-icons/lu";
import { buttonClassName } from "@/components/ui/button-styles";
import { authClient } from "@/lib/auth-client";
import { showToast } from "@/stores";

interface ImpersonateButtonProps {
	userId: string;
}

/** superAdmin only: opens the storefront using the customer's identity. */
export function ImpersonateButton({ userId }: ImpersonateButtonProps) {
	const { t } = useTranslation();
	const [pending, setPending] = useState(false);

	async function impersonate() {
		setPending(true);
		const { error } = await authClient.admin.impersonateUser({ userId });
		if (error) {
			setPending(false);
			showToast(t("admin.customers.impersonate.error"), "negative");
			return;
		}
		showToast(t("admin.customers.impersonate.success"), "positive");
		// Full reload so every cached query and the session cookie cache restart as the customer.
		window.location.assign("/");
	}

	return (
		<button
			className={buttonClassName({
				className: "inline-flex cursor-pointer gap-2 disabled:cursor-not-allowed",
				size: "sm",
				variant: "outline",
			})}
			disabled={pending}
			onClick={impersonate}
			type="button"
		>
			<LuUserCheck className="size-4" />
			{t("admin.customers.impersonate.action")}
		</button>
	);
}
