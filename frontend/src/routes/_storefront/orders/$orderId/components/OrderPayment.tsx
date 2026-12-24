import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { PaymentStep, useSavePaymentIdentity } from "@/components/payment";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Skeleton } from "@/components/ui/Skeleton";
import { getCustomersMeQueryOptions } from "@/lib/api";
import { slug } from "@/lib/variant";
import { useAuthStore } from "@/stores/auth";

interface OrderPaymentProps {
	amountCents: number;
	orderId: string;
}

/** Lets the buyer pay an order left awaiting payment at checkout. */
export function OrderPayment({ amountCents, orderId }: OrderPaymentProps) {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const customerName = useAuthStore(state => state.user?.name ?? "");
	const customerQuery = getCustomersMeQueryOptions({ slug: slug ?? "" });
	const { data: customer, isPending } = useQuery(customerQuery);
	const { isSavingIdentity, saveIdentity } = useSavePaymentIdentity(saved =>
		queryClient.setQueryData(customerQuery.queryKey, saved),
	);
	const reloadOrder = () => queryClient.invalidateQueries({ queryKey: ["customer-order", orderId] });

	return (
		<section className="space-y-4">
			<SectionHeading
				subtitle={t("store.checkout.payment.subtitle")}
				title={t("store.checkout.payment.title")}
			/>
			{isPending ? (
				<Skeleton className="h-64 w-full" />
			) : (
				<PaymentStep
					amountCents={amountCents}
					customerCpf={customer?.cpf ?? null}
					customerName={customerName}
					customerPhone={customer?.phone ?? null}
					ensureOrder={() => Promise.resolve(orderId)}
					isSavingIdentity={isSavingIdentity}
					onConfirmed={() => void reloadOrder()}
					onIdentitySubmit={saveIdentity}
					onPriceChanged={reloadOrder}
					slug={slug ?? ""}
				/>
			)}
		</section>
	);
}
