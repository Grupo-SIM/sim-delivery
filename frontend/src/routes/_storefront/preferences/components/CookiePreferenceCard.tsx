import { useTranslation } from "react-i18next";
import { LuCookie } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { useConsentStore } from "@/stores/consent";

export function CookiePreferenceCard() {
	const { t } = useTranslation("common");
	const openPreferences = useConsentStore(state => state.openPreferences);
	return (
		<div className="space-y-4 rounded-xl border border-border bg-card p-5 text-card-foreground">
			<div>
				<h2 className="font-semibold text-lg">{t("privacy.preferencesTitle")}</h2>
				<p className="mt-1 text-muted-foreground text-sm">{t("privacy.preferencesDescription")}</p>
			</div>
			<Button onClick={openPreferences} type="button" variant="outline">
				<LuCookie aria-hidden className="size-4" />
				{t("privacy.preferencesTitle")}
			</Button>
		</div>
	);
}
