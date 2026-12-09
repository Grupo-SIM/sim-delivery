import type { TFunction } from "i18next";
import { getOrdersByOrderIdReceipt } from "@/lib/api";
import { getOrderReceiptLabels } from "./-receipt-labels";
import type { ReceiptCopy } from "./-order-receipt-pdf";

/** Fetches an order's receipt once and renders one PDF blob per requested copy (store first, then customer). */
export async function createOrderReceiptBlobs(
	orderId: string,
	t: TFunction,
	copies: ReceiptCopy[] = ["store"],
): Promise<Blob[]> {
	const [receipt, { createOrderReceiptPdf }] = await Promise.all([
		getOrdersByOrderIdReceipt(orderId),
		import("./-order-receipt-pdf"),
	]);
	const labels = getOrderReceiptLabels(t, receipt.payment?.method, receipt.payment?.status, receipt.status);
	return copies.map(copy => createOrderReceiptPdf(receipt, labels, copy).output("blob"));
}

/** Store copy only (full receipt). */
export async function createOrderReceiptBlob(orderId: string, t: TFunction): Promise<Blob> {
	return (await createOrderReceiptBlobs(orderId, t, ["store"]))[0];
}
