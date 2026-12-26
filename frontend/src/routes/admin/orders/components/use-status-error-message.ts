import { useTranslation } from "react-i18next";

/** Message for a refused status change; a failed refund keeps the order as it was and says why. */
export function useStatusErrorMessage() {
	const { t } = useTranslation();

	return (error: unknown): string => {
		const data = (error as { data?: { description?: string; error?: string } }).data;
		if (data?.error === "REFUND_FAILED")
			return [t("admin.orders.updateStatus.errors.REFUND_FAILED"), data.description]
				.filter(Boolean)
				.join(" ");
		if (data?.error === "ORDER_REFUNDED") return t("admin.orders.updateStatus.errors.ORDER_REFUNDED");
		return t("admin.orders.updateStatus.errors.generic");
	};
}
