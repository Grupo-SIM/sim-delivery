import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useWhatsAppStatus, WHATSAPP_POLL_MS } from "@/hooks/use-whatsapp-status";
import { showToast } from "@/stores";

/**
 * Keeps warning managers while a WhatsApp session that was connected before needs a new QR Code scan.
 * Unit sessions name the affected unit; the company session is only a fallback for units
 * without a working session, so it warns only when some unit still depends on it.
 * Sessions that never connected are not "disconnected": they only get the red dot in the sidebar.
 */
export function WhatsAppReauthToasts() {
	const { t } = useTranslation();
	const { companyReauth, reauthUnits } = useWhatsAppStatus();
	const messages = [...reauthUnits.map(unit => t("admin.units.whatsApp.reauthToastUnit", { unit })), ...(companyReauth ? [t("admin.units.whatsApp.reauthToast")] : [])];
	const messagesKey = JSON.stringify(messages);

	useEffect(() => {
		const list: string[] = JSON.parse(messagesKey);
		if (list.length === 0) return;
		const warn = () => {
			for (const message of list) showToast(message, "warning");
		};
		warn();
		const timer = setInterval(warn, WHATSAPP_POLL_MS);
		return () => clearInterval(timer);
	}, [messagesKey]);

	return null;
}
