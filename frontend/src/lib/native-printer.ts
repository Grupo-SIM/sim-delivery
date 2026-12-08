import { invoke, isTauri } from "@tauri-apps/api/core";
import { pdfToEscPos } from "./escpos-raster";

export interface NativePrinter {
	isDefault: boolean;
	name: string;
}

/** Silent printing is only available in the Tauri desktop shell. */
export const canPrintNatively = () => isTauri();

export async function listNativePrinters(): Promise<NativePrinter[]> {
	const printers = await invoke<{ is_default: boolean; name: string }[]>("list_printers");
	return printers.map(({ is_default, name }) => ({ isDefault: is_default, name }));
}

/**
 * Sends a PDF to the named thermal printer without showing any dialog. Thermal printers take RAW data and
 * do not understand PDF (they would print its source), so the page is rasterized to ESC/POS first.
 */
export async function printPdfNatively(printer: string, pdf: Blob): Promise<void> {
	const bytes = Array.from(await pdfToEscPos(pdf));
	await invoke("print_raw", { data: bytes, printer });
}

/** Opens a PDF in the OS default viewer so the user can print it with the system dialog. */
export async function openPdfNatively(pdf: Blob, filename: string): Promise<void> {
	const bytes = Array.from(new Uint8Array(await pdf.arrayBuffer()));
	await invoke("open_pdf", { filename, pdf: bytes });
}
