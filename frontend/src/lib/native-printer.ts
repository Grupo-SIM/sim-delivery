import { invoke, isTauri } from "@tauri-apps/api/core";
import { pdfToEscPos } from "./escpos-raster";

export interface NativePrinter {
	isDefault: boolean;
	/** Human-readable name shown in the UI. */
	label: string;
	/** Stable identifier: the OS printer name, or `net:host:port` for a network printer. */
	name: string;
}

/** Default raw (JetDirect) port of network thermal printers. */
export const NETWORK_PRINTER_PORT = 9100;
const NETWORK_PREFIX = "net:";

export const networkPrinterId = (host: string, port = NETWORK_PRINTER_PORT) => `${NETWORK_PREFIX}${host}:${port}`;

export function parseNetworkPrinterId(id: string): { host: string; port: number } | null {
	if (!id.startsWith(NETWORK_PREFIX)) return null;
	const address = id.slice(NETWORK_PREFIX.length);
	const separator = address.lastIndexOf(":");
	const port = Number(address.slice(separator + 1));
	if (separator <= 0 || !Number.isInteger(port)) return null;
	return { host: address.slice(0, separator), port };
}

/** Accepts `host` or `host:port` typed by the user; returns null when it is not a usable address. */
export function parseNetworkAddress(input: string): { host: string; port: number } | null {
	const match = /^([A-Za-z0-9._-]+)(?::(\d{1,5}))?$/.exec(input.trim());
	if (!match) return null;
	const port = match[2] ? Number(match[2]) : NETWORK_PRINTER_PORT;
	return port >= 1 && port <= 65535 ? { host: match[1], port } : null;
}

export const networkPrinterLabel = (id: string) => {
	const address = parseNetworkPrinterId(id);
	return address ? `${address.host}:${address.port}` : id;
};

/** Hosts on the local /24 subnet accepting connections on the printer port. */
export const scanNetworkPrinters = (port = NETWORK_PRINTER_PORT) => invoke<string[]>("scan_network_printers", { port });

/** Silent printing is only available in the Tauri desktop shell. */
export const canPrintNatively = () => isTauri();

export async function listNativePrinters(): Promise<NativePrinter[]> {
	const printers = await invoke<{ is_default: boolean; name: string }[]>("list_printers");
	return printers.map(({ is_default, name }) => ({ isDefault: is_default, label: name, name }));
}

/**
 * Sends a PDF to the named thermal printer without showing any dialog. Thermal printers take RAW data and
 * do not understand PDF (they would print its source), so the page is rasterized to ESC/POS first.
 */
export async function printPdfNatively(printer: string, pdf: Blob): Promise<void> {
	const bytes = Array.from(await pdfToEscPos(pdf));
	const network = parseNetworkPrinterId(printer);
	if (network) await invoke("print_network", { data: bytes, host: network.host, port: network.port });
	else await invoke("print_raw", { data: bytes, printer });
}

/** Opens a PDF in the OS default viewer so the user can print it with the system dialog. */
export async function openPdfNatively(pdf: Blob, filename: string): Promise<void> {
	const bytes = Array.from(new Uint8Array(await pdf.arrayBuffer()));
	await invoke("open_pdf", { filename, pdf: bytes });
}
