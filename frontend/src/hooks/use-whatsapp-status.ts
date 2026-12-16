import { useQueries } from "@tanstack/react-query";
import { getUnitsByUnitIdWhatsappQueryOptions, useGetBrandingWhatsapp, useGetUnits } from "@/lib/api";

const REAUTH_STATUSES = new Set(["SCAN_QR_CODE", "PASSKEY_REQUIRED", "PASSKEY_CONFIRMATION_REQUIRED"]);
export const WHATSAPP_POLL_MS = 60_000;

const needsReauth = (status: string | null | undefined) => Boolean(status && REAUTH_STATUSES.has(status));

/**
 * WhatsApp session health for the company and its units (polled).
 * A unit is covered when its own session works or, failing that, the company session does.
 */
export function useWhatsAppStatus(enabled = true) {
	const { data: units } = useGetUnits({ query: { enabled } });
	const { data: company } = useGetBrandingWhatsapp({ query: { enabled, refetchInterval: WHATSAPP_POLL_MS, retry: false } });
	const unitStatuses = useQueries({
		queries: (units ?? []).map(unit => ({
			...getUnitsByUnitIdWhatsappQueryOptions(unit.id),
			enabled,
			refetchInterval: WHATSAPP_POLL_MS,
			retry: false,
		})),
	});

	const loaded = enabled && units !== undefined && unitStatuses.every(query => !query.isPending);
	const someUnitNotWorking = loaded && unitStatuses.some(query => query.data?.status !== "WORKING");
	const companyWorking = company?.status === "WORKING";

	// Warn about a disconnection only when the session did connect once (lastConnectedAt set).
	const reauthUnits = loaded ? (units ?? []).filter((_, index) => needsReauth(unitStatuses[index]?.data?.status) && unitStatuses[index]?.data?.lastConnectedAt).map(unit => unit.name) : [];
	const companyReauth = loaded && needsReauth(company?.status) && Boolean(company?.lastConnectedAt) && someUnitNotWorking;

	// Red dots: company state unknown (e.g. no permission) never flags units.
	const uncovered = loaded && company !== undefined && !companyWorking;
	const notConnectedUnits = uncovered ? (units ?? []).filter((_, index) => unitStatuses[index]?.data?.status !== "WORKING").map(unit => ({ id: unit.id, name: unit.name })) : [];
	const companyNotConnected = notConnectedUnits.length > 0;

	return { companyNotConnected, companyReauth, notConnectedUnits, reauthUnits };
}
