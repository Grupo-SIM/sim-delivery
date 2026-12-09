import { useQueries } from "@tanstack/react-query";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { getUnitsByUnitIdWhatsappQueryOptions, useGetBrandingWhatsapp, useGetUnits } from "@/lib/api";
import { showToast } from "@/stores";

const REAUTH_STATUSES = new Set(["SCAN_QR_CODE", "PASSKEY_REQUIRED", "PASSKEY_CONFIRMATION_REQUIRED"]);
const POLL_MS = 60_000;

const needsReauth = (status: string | null | undefined) => Boolean(status && REAUTH_STATUSES.has(status));

/**
 * Keeps warning managers while a WhatsApp session needs a new QR Code scan.
 * Unit sessions name the affected unit; the company session is only a fallback for units
 * without a working session, so it warns only when some unit still depends on it.
 */
export function WhatsAppReauthToasts() {
	const { t } = useTranslation();
	const { data: units } = useGetUnits();
	const { data: company } = useGetBrandingWhatsapp({
		query: { refetchInterval: POLL_MS, retry: false },
	});
	const unitStatuses = useQueries({
		queries: (units ?? []).map(unit => ({
			...getUnitsByUnitIdWhatsappQueryOptions(unit.id),
			refetchInterval: POLL_MS,
			retry: false,
		})),
	});

	const unitsLoaded = units !== undefined && unitStatuses.every(query => !query.isPending);
	const reauthUnits = unitsLoaded ? (units ?? []).filter((_, index) => needsReauth(unitStatuses[index]?.data?.status)).map(unit => unit.name) : [];
	const someUnitNotWorking = unitsLoaded && unitStatuses.some(query => query.data?.status !== "WORKING");
	const companyReauth = unitsLoaded && needsReauth(company?.status) && someUnitNotWorking;
	const messages = [...reauthUnits.map(unit => t("admin.units.whatsApp.reauthToastUnit", { unit })), ...(companyReauth ? [t("admin.units.whatsApp.reauthToast")] : [])];
	const messagesKey = JSON.stringify(messages);

	useEffect(() => {
		const list: string[] = JSON.parse(messagesKey);
		if (list.length === 0) return;
		const warn = () => {
			for (const message of list) showToast(message, "warning");
		};
		warn();
		const timer = setInterval(warn, POLL_MS);
		return () => clearInterval(timer);
	}, [messagesKey]);

	return null;
}
