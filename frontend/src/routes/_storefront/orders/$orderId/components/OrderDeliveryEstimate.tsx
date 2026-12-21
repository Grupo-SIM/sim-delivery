import { useTranslation } from "react-i18next";
import { LuClock3 } from "react-icons/lu";

interface OrderDeliveryEstimateProps {
	deliveryMethod: "delivery" | "pickup";
	from: string | null;
	status: string;
	to: string | null;
}

const ACTIVE_STATUSES = new Set(["recebido", "em_preparo", "pronto", "saiu_para_entrega"]);
const formatTime = (value: Date) => new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" }).format(value);

/** Frozen delivery window: the range until the courier leaves, only the upper bound afterwards, and an honest
 * "late" notice once it has passed. Hidden once the order is finished or when it has no window. */
export function OrderDeliveryEstimate({ deliveryMethod, from, status, to }: OrderDeliveryEstimateProps) {
	const { t } = useTranslation();
	if (!from || !to || !ACTIVE_STATUSES.has(status)) return null;

	const start = new Date(from);
	const end = new Date(to);
	const now = new Date();
	const time = { end: formatTime(end), start: formatTime(start) };
	const label =
		now > end
			? t("store.checkout.tracking.estimate.delayed", time)
			: status === "saiu_para_entrega" || now >= start
				? t("store.checkout.tracking.estimate.arrivesBy", time)
				: t(
						deliveryMethod === "pickup"
							? "store.checkout.tracking.estimate.windowPickup"
							: "store.checkout.tracking.estimate.window",
						time,
					);

	return (
		<p className="flex items-center gap-1.5 font-medium text-primary text-sm">
			<LuClock3 className="size-4" />
			{label}
		</p>
	);
}
