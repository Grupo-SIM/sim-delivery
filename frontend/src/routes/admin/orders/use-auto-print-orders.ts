import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useGetOrders } from "@/lib/api";
import { playReceiptChime } from "@/lib/play-receipt-chime";
import { canPrintNatively, printPdfNatively } from "@/lib/native-printer";
import { isStaff } from "@/lib/staff-guard";
import { showToast, useAuthStore, useAutoPrintStore } from "@/stores";
import { createOrderReceiptBlobs } from "./-create-receipt-blob";
import { useOrderEvents } from "./use-order-events";

/** Order status that marks a confirmed (paid) order. */
const RECEIVED_STATUS = "recebido";
/** Safety net for events lost between server replicas; payment webhooks normally push through SSE. */
const SAFETY_REFETCH_MS = 30_000;

/**
 * Silently prints the receipt of every order that reaches "recebido" while at least one auto-print printer is selected.
 * Mounted at the app root, for staff only, so it keeps working on any screen: the payment webhook confirms the
 * order, the order SSE stream signals it, and this hook refetches and prints it.
 * Fetches its own unfiltered list so board search/date filters never hide a new order.
 */
export function useAutoPrintOrders() {
	const { t } = useTranslation();
	const { markPrinted, printedIds, printers, unitId } = useAutoPrintStore();
	const role = useAuthStore(state => state.role);
	const active = printers.length > 0 && canPrintNatively() && isStaff(role);
	useOrderEvents(unitId, active);
	const ordersQuery = useGetOrders(unitId ? { unitId } : {}, {
		query: { enabled: active, refetchInterval: SAFETY_REFETCH_MS },
	});
	const inFlightRef = useRef(new Set<string>());
	// Unit whose backlog was already baselined. Starts set when auto-print was left on, so orders
	// confirmed while the app was closed still print on launch.
	const baselineUnitRef = useRef<string | null>(printers.length > 0 ? unitId : null);

	const received = ordersQuery.data?.filter(order => order.status === RECEIVED_STATUS) ?? [];

	useEffect(() => {
		if (printers.length === 0) baselineUnitRef.current = null;
	}, [printers.length]);

	useEffect(() => {
		if (!active || !ordersQuery.data) return;

		// Turning auto-print on (or switching unit) must not dump the existing backlog on the printer.
		if (baselineUnitRef.current !== unitId) {
			baselineUnitRef.current = unitId;
			markPrinted(received.map(order => order.id));
			return;
		}

		const pending = received.filter(order => !printedIds.includes(order.id) && !inFlightRef.current.has(order.id));
		for (const order of pending) {
			inFlightRef.current.add(order.id);
			void (async () => {
				try {
					// Store copy first, then the customer copy (blocks hidden for the customer omitted).
					const blobs = await createOrderReceiptBlobs(order.id, t, ["store", "customer"]);
					// Every selected printer prints independently; one failing never blocks the others.
					const results = await Promise.allSettled(
						printers.map(async printer => {
							for (const blob of blobs) await printPdfNatively(printer, blob);
						}),
					);
					const failed = results.filter(result => result.status === "rejected");
					for (const result of failed) console.error("Auto print failed", result.reason);
					// Mark printed when any printer succeeded, so retries never duplicate receipts.
					if (failed.length < results.length) {
						markPrinted([order.id]);
						playReceiptChime();
					}
					if (failed.length > 0) showToast(t("admin.orders.autoPrint.error"), "negative");
				} catch (error) {
					console.error("Auto print failed", error);
					showToast(t("admin.orders.autoPrint.error"), "negative");
				} finally {
					inFlightRef.current.delete(order.id);
				}
			})();
		}
	}, [active, markPrinted, ordersQuery.data, printedIds, printers, received, t, unitId]);
}
