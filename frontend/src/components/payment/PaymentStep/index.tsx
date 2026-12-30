import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { FaCreditCard } from "react-icons/fa";
import { FaPix } from "react-icons/fa6";
import { Skeleton } from "@/components/ui/Skeleton";
import { getPaymentsCardsQueryOptions, usePostPaymentsCard } from "@/lib/api";
import { resolveCustomerPhone } from "@/lib/brazilian-phone";
import { showAlert } from "@/stores";
import { useAuthStore } from "@/stores/auth";
import { CardPaymentForm, type CardPaymentValue } from "./CardPaymentForm";
import { CardPaymentPending } from "./CardPaymentPending";
import { PaymentIdentityForm } from "./PaymentIdentityForm";
import { PixPanel } from "./PixPanel";
import { hasCompletePaymentIdentity } from "./payment-identity";
import { syncCardPaymentStatus } from "./sync-card-payment-status";
import { trackAddPaymentInfoOnce } from "./track-payment-info";

type PaymentMethod = "card" | "pix";

interface PaymentStepProps {
	amountCents: number;
	/** CPF already stored on the customer profile, if any. */
	customerCpf: string | null;
	customerName: string;
	customerPhone: string | null;
	isSavingIdentity: boolean;
	onIdentitySubmit: (value: { cpf: string; name: string; phone: string }) => void;
	onConfirmed: () => void;
	/** The charge was refused because SimIntPay repriced the order; reload its total before the buyer retries. */
	onPriceChanged: () => Promise<void>;
	/** Creates (or reuses) the order on the first real payment attempt and resolves its id. */
	ensureOrder: () => Promise<string>;
	slug: string;
}

export function PaymentStep({
	amountCents,
	customerCpf,
	customerName,
	customerPhone,
	isSavingIdentity,
	onConfirmed,
	onIdentitySubmit,
	ensureOrder,
	onPriceChanged,
	slug,
}: PaymentStepProps) {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const accountPhone = useAuthStore(state => state.user?.phoneNumber);
	const phone = resolveCustomerPhone(customerPhone, accountPhone);
	const [method, setMethod] = useState<PaymentMethod>("card");
	const [pixCpf, setPixCpf] = useState(customerCpf);
	const [reauthCardId, setReauthCardId] = useState<string>();
	const [cardPaymentToken, setCardPaymentToken] = useState<string | null>(null);
	const [isPreparingOrder, setIsPreparingOrder] = useState(false);
	const hasFullName = customerName.trim().split(/\s+/).filter(Boolean).length >= 2;
	const identityComplete = hasCompletePaymentIdentity(customerName, customerCpf, phone);

	const { data: savedCards, isPending: savedCardsPending } = useQuery(getPaymentsCardsQueryOptions({ slug }));
	const { isPending: isPayingCard, mutate: payWithCard } = usePostPaymentsCard();

	async function handleCardSubmit(value: CardPaymentValue) {
		setIsPreparingOrder(true);
		let orderId: string;
		try {
			orderId = await ensureOrder();
		} catch (error) {
			const data = (error as { data?: { description?: string; error?: string; handled?: boolean } }).data;
			if (data?.error === "PRICE_CHANGED") {
				await onPriceChanged();
				void showAlert(t("store.checkout.payment.card.errors.PRICE_CHANGED"));
			}
			setIsPreparingOrder(false);
			return;
		}
		setIsPreparingOrder(false);
		trackAddPaymentInfoOnce(orderId, amountCents, "card");
		payWithCard(
			{ data: { ...value, orderId, slug } },
			{
				onError: error => {
					if (error.data.error === "SAVED_CARD_REAUTH_REQUIRED") setReauthCardId(value.savedCardId);
					if (error.data.error === "PRICE_CHANGED") void onPriceChanged();
					const message = t(`store.checkout.payment.card.errors.${error.data.error}`, {
						defaultValue: t("store.checkout.payment.card.error"),
					});
					void showAlert(message);
				},
				onSuccess: async payment => {
					await syncCardPaymentStatus(queryClient, payment);
					if (payment.status === "confirmed") onConfirmed();
					else setCardPaymentToken(payment.token);
				},
			},
		);
	}

	const handleCardFailed = useCallback(() => setCardPaymentToken(null), []);

	const methods: { icon: typeof FaCreditCard; key: PaymentMethod; label: string }[] = [
		{ icon: FaCreditCard, key: "card", label: t("store.checkout.payment.methodCard") },
		{ icon: FaPix, key: "pix", label: t("store.checkout.payment.methodPix") },
	];

	return (
		<div className="space-y-4">
			{!identityComplete && (
				<PaymentIdentityForm
					initialCpf={customerCpf}
					initialName={hasFullName ? customerName : ""}
					initialPhone={phone}
					isSaving={isSavingIdentity}
					onSubmit={onIdentitySubmit}
				/>
			)}

			{identityComplete && (
				<>
					<div className="grid grid-cols-2 gap-3">
						{methods.map(option => (
							<button
								className={`flex cursor-pointer flex-col items-start gap-1 rounded-xl border p-4 text-left transition-colors ${
									method === option.key
										? "border-primary bg-primary/5 text-foreground"
										: "border-border text-muted-foreground hover:border-primary/40"
								}`}
								key={option.key}
								onClick={() => setMethod(option.key)}
								type="button"
							>
								<option.icon className="size-5" />
								<span className="font-medium text-sm">{option.label}</span>
							</button>
						))}
					</div>

					{method === "card" && cardPaymentToken ? (
						<CardPaymentPending
							onConfirmed={onConfirmed}
							onFailed={handleCardFailed}
							token={cardPaymentToken}
						/>
					) : method === "card" && savedCardsPending ? (
						<div className="space-y-3">
							<Skeleton className="h-12 w-full" />
							<Skeleton className="h-12 w-full" />
							<Skeleton className="h-12 w-full" />
						</div>
					) : (
						method === "card" && (
							<CardPaymentForm
								amountCents={amountCents}
								customerCpf={customerCpf}
								isPending={isPayingCard || isPreparingOrder}
								onSubmit={handleCardSubmit}
								reauthCardId={reauthCardId}
								savedCards={savedCards ?? []}
							/>
						)
					)}

					{method === "pix" && (
						<PixPanel
							amountCents={amountCents}
							customerCpf={pixCpf}
							ensureOrder={ensureOrder}
							onConfirmed={onConfirmed}
							onCpfSaved={setPixCpf}
							onPriceChanged={onPriceChanged}
							slug={slug}
						/>
					)}
				</>
			)}
		</div>
	);
}
