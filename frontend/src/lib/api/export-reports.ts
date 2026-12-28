import ky from "ky";
import { downloadBlob } from "@/lib/download-blob";
import { runtimeConfig } from "@/lib/runtime-config";

export interface ExportReportsParams {
	endDate?: string;
	period?: string;
	startDate?: string;
	timezone?: string;
	unitId?: string;
}

function getFileName(contentDisposition: string | null): string {
	const match = contentDisposition?.match(/filename="?([^"]+)"?/);
	return match?.[1] ?? `relatorio-${new Date().toISOString().slice(0, 10)}.xlsx`;
}

/**
 * Downloads the dashboard spreadsheet. Hand-written (not kubb-generated) because the response is a
 * binary workbook rather than JSON — same reason `upload-media` talks to `ky` directly.
 */
export async function exportReports(params: ExportReportsParams): Promise<void> {
	// Kubb's shared client JSON-parses every response; XLSX downloads must remain binary.
	const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	const searchParams = Object.entries({ timezone, ...params }).filter((entry): entry is [string, string] =>
		Boolean(entry[1]),
	);
	const response = await ky.get(`${runtimeConfig.apiUrl}/reports/export`, {
		credentials: "include",
		searchParams,
		timeout: false,
	});
	downloadBlob(await response.blob(), getFileName(response.headers.get("content-disposition")));
}
