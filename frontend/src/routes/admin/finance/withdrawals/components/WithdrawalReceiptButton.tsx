import { useState } from "react";
import { useTranslation } from "react-i18next";
import { LuDownload } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { downloadWithdrawalReceipt } from "@/lib/api";
import { showToast } from "@/stores";

interface WithdrawalReceiptButtonProps {
	withdrawalId: string;
}

export function WithdrawalReceiptButton({ withdrawalId }: WithdrawalReceiptButtonProps) {
	const { t } = useTranslation();
	const [isDownloading, setIsDownloading] = useState(false);

	async function download() {
		setIsDownloading(true);
		try {
			await downloadWithdrawalReceipt(withdrawalId);
		} catch {
			showToast(t("admin.withdrawals.receipt.error"), "negative");
		} finally {
			setIsDownloading(false);
		}
	}

	return (
		<Button
			aria-label={t("admin.withdrawals.receipt.downloadLabel")}
			disabled={isDownloading}
			onClick={() => void download()}
			size="sm"
			type="button"
			variant="outline"
		>
			<LuDownload aria-hidden className="size-4" /> {t("admin.withdrawals.receipt.download")}
		</Button>
	);
}
