import ky from "ky";
import { downloadBlob } from "@/lib/download-blob";
import { runtimeConfig } from "@/lib/runtime-config";

const EXTENSIONS: Record<string, string> = {
	"application/pdf": ".pdf",
	"image/jpeg": ".jpg",
	"image/png": ".png",
	"image/webp": ".webp",
};

/** Downloads a withdrawal's payment receipt. Hand-written because Kubb's client JSON-parses every response. */
export async function downloadWithdrawalReceipt(withdrawalId: string): Promise<void> {
	const response = await ky.get(
		`${runtimeConfig.apiUrl}/finance/withdrawals/${encodeURIComponent(withdrawalId)}/receipt`,
		{
			credentials: "include",
			timeout: false,
		},
	);
	const blob = await response.blob();
	const type = blob.type.split(";")[0]?.trim() ?? "";
	downloadBlob(blob, `comprovante-saque-${withdrawalId}${EXTENSIONS[type] ?? ""}`);
}
