import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { LuRefreshCw } from "react-icons/lu";
import { canUpdateNatively, checkNativeUpdate } from "@/lib/native-updater";
import { showToast } from "@/stores";

/** Shows the running version and lets staff check for a newer release on demand. */
export function AdminVersion() {
	const { t } = useTranslation();

	const checkMutation = useMutation({
		mutationFn: async () => {
			// Browser builds are always served fresh: reloading is the update.
			if (!canUpdateNatively()) {
				window.location.reload();
				return "reloaded";
			}
			// The user asked to update: install straight away (relaunches the app), no banner or prompt.
			const update = await checkNativeUpdate();
			if (!update) return "upToDate";
			await update.install();
			return "installed";
		},
		onError: () => showToast(t("desktopUpdate.error"), "negative"),
		onSuccess: result => {
			if (result === "upToDate") showToast(t("admin.appVersion.upToDate"), "positive");
		},
	});

	return (
		<div className="flex flex-wrap items-center gap-2 text-primary-foreground/80 text-xs">
			<span>{t("admin.appVersion.label", { version: __APP_VERSION__ })}</span>
			<button
				className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-primary-foreground/40 px-2 py-1 transition-colors hover:bg-primary-foreground/10 disabled:cursor-not-allowed disabled:opacity-60"
				disabled={checkMutation.isPending}
				onClick={() => checkMutation.mutate()}
				type="button"
			>
				<LuRefreshCw aria-hidden className={checkMutation.isPending ? "size-3 animate-spin" : "size-3"} />
				{t(checkMutation.isPending ? "admin.appVersion.checking" : "admin.appVersion.check")}
			</button>
		</div>
	);
}
