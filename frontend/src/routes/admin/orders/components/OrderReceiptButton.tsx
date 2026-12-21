import { useQuery } from "@tanstack/react-query";
import { type MouseEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { LuPrinter } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/Tooltip";
import { canPrintNatively, listNativePrinters, openPdfNatively, printPdfNatively } from "@/lib/native-printer";
import { showAlert } from "@/stores";
import { prepareReceiptTarget, printReceiptPdf } from "../-open-pdf-blob";
import { createOrderReceiptBlob } from "../-create-receipt-blob";
import { ReceiptPrinterMenu } from "./ReceiptPrinterMenu";

interface OrderReceiptButtonProps {
	orderId: string;
}

export function OrderReceiptButton({ orderId }: OrderReceiptButtonProps) {
	const { t } = useTranslation();
	const [isPreparing, setIsPreparing] = useState(false);
	const [anchor, setAnchor] = useState<HTMLElement | null>(null);
	const menuOpen = anchor !== null;
	const native = canPrintNatively();
	const printersQuery = useQuery({ enabled: native, queryFn: listNativePrinters, queryKey: ["native-printers"] });

	/** `printer` is the chosen desktop printer; `null` opens the system viewer (and is the browser path). */
	async function handlePrint(printer: string | null) {
		setAnchor(null);
		const pdfWindow = native ? null : prepareReceiptTarget();
		setIsPreparing(true);
		try {
			const blob = await createOrderReceiptBlob(orderId, t);
			if (native && printer) await printPdfNatively(printer, blob);
			else if (native) await openPdfNatively(blob, `pedido-${orderId}.pdf`);
			else await printReceiptPdf(blob, pdfWindow, `pedido-${orderId}.pdf`);
		} catch (error) {
			console.error("Receipt print failed", error);
			pdfWindow?.close();
			void showAlert(t("admin.orders.receipt.error"), t("admin.orders.receipt.errorTitle"));
		} finally {
			setIsPreparing(false);
		}
	}

	function handleClick(event: MouseEvent<HTMLButtonElement>) {
		// Desktop: always let the user pick the printer; browser: straight to the print dialog.
		if (native) setAnchor(current => (current ? null : event.currentTarget));
		else void handlePrint(null);
	}

	const label = isPreparing ? t("admin.orders.receipt.preparing") : t("admin.orders.receipt.action");

	return (
		<>
			<Tooltip content={label} open={menuOpen ? false : undefined}>
				<Button
					aria-expanded={native ? menuOpen : undefined}
					aria-haspopup={native ? "menu" : undefined}
					aria-label={label}
					disabled={isPreparing}
					onClick={handleClick}
					size="icon"
					type="button"
					variant="outline"
				>
					<LuPrinter aria-hidden className="size-4" />
				</Button>
			</Tooltip>
			{menuOpen && (
				<ReceiptPrinterMenu
					onClose={() => setAnchor(null)}
					onPrint={printer => void handlePrint(printer)}
					printers={printersQuery.data ?? []}
					trigger={anchor}
				/>
			)}
		</>
	);
}
