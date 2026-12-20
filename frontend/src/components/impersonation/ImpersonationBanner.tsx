import { useState } from "react";
import { useTranslation } from "react-i18next";
import { buttonClassName } from "@/components/ui/button-styles";
import { authClient } from "@/lib/auth-client";
import { useAuthStore } from "@/stores/auth";

/** Shown while a superAdmin is acting as a customer; restores the admin session. */
export function ImpersonationBanner() {
	const { t } = useTranslation();
	const { data } = authClient.useSession();
	const user = useAuthStore(state => state.user);
	const [pending, setPending] = useState(false);

	const impersonatedBy = (data?.session as { impersonatedBy?: string | null } | undefined)?.impersonatedBy;
	if (!impersonatedBy) return null;

	async function stop() {
		setPending(true);
		await authClient.admin.stopImpersonating();
		window.location.assign("/admin/customers");
	}

	return (
		<div className="sticky top-0 z-50 flex flex-wrap items-center justify-center gap-3 bg-amber-500 px-4 py-2 text-black text-sm">
			<span>{t("impersonation.banner", { name: user?.name ?? data?.user.name ?? t("common.customer") })}</span>
			<button
				className={buttonClassName({
					className: "cursor-pointer disabled:cursor-not-allowed",
					size: "sm",
					variant: "outline",
				})}
				disabled={pending}
				onClick={stop}
				type="button"
			>
				{t("impersonation.stop")}
			</button>
		</div>
	);
}
