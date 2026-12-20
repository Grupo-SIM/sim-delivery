import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { LuStore, LuTriangleAlert } from "react-icons/lu";
import { PickupAddress } from "@/components/storefront";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
	type GetPublicUnits200,
	type PostCustomersMe200,
	postPublicCouponsValidate,
	usePostOrdersFeesQuote,
	usePostPublicFreightSimulate,
} from "@/lib/api";
import { formatEtaRange } from "@/lib/format-eta-range";
import { formatMoney } from "@/lib/formatMoney";
import { type AppliedCoupon, type CartItem, cartDisplayTotalCents } from "@/stores";
import { CheckoutFees } from "./CheckoutFees";
import { CheckoutItemRow } from "./CheckoutItemRow";

export type DeliveryMethod = "delivery" | "pickup";
type Address = PostCustomersMe200["addresses"][number];

export type { AppliedCoupon } from "@/stores";

interface OrderReviewProps {
	address: Address | null;
	appliedCoupon: AppliedCoupon | null;
	availableMethods: string[];
	cashbackBalanceCents: number;
	cashbackRedeemCents: number;
	deliveryMethod: DeliveryMethod;
	items: CartItem[];
	isPending: boolean;
	loyaltyBalancePoints: number;
	loyaltyRedeemPoints: number;
	onChangeCashbackRedeem: (cents: number) => void;
	onChangeDeliveryMethod: (method: DeliveryMethod) => void;
	onChangeLoyaltyRedeem: (points: number) => void;
	onEditItem: (item: CartItem) => void;
	onOpenAddressSelector: () => void;
	onOpenAddressCreator: () => void;
	onSetCoupon: (coupon: AppliedCoupon | null) => void;
	/** Receives the quoted total shown to the buyer, so payment can start before any order exists. */
	onSubmit: (totalCents: number) => void;
	subtotal: number;
	unit: GetPublicUnits200[number] | undefined;
	unitDeliveryFee: number;
	unitId: string;
	unitSlug: string;
	slug: string;
}

export function OrderReview({
	address,
	appliedCoupon,
	availableMethods,
	cashbackBalanceCents,
	cashbackRedeemCents,
	deliveryMethod,
	items,
	isPending,
	loyaltyBalancePoints,
	loyaltyRedeemPoints,
	onChangeCashbackRedeem,
	onChangeDeliveryMethod,
	onChangeLoyaltyRedeem,
	onEditItem,
	onOpenAddressSelector,
	onOpenAddressCreator,
	onSetCoupon,
	onSubmit,
	subtotal,
	unit,
	unitDeliveryFee,
	unitId,
	unitSlug,
	slug,
}: OrderReviewProps) {
	const { t } = useTranslation();
	const [couponInput, setCouponInput] = useState(appliedCoupon?.code ?? "");
	const [couponError, setCouponError] = useState<string | null>(null);
	const [isValidating, setIsValidating] = useState(false);
	const {
		data: freight,
		error: freightError,
		isPending: isSimulatingFreight,
		mutate: simulateFreight,
	} = usePostPublicFreightSimulate();
	const {
		data: feeQuote,
		error: feeQuoteError,
		isPending: isQuotingFees,
		mutate: quoteFees,
	} = usePostOrdersFeesQuote();

	const freightEta = formatEtaRange(freight?.etaMinMinutes, freight?.etaMaxMinutes);
	const neighborhoodDelivery = unit?.neighborhoodDelivery ?? null;
	const hasCoordinates = address?.latitude != null && address?.longitude != null;
	// Neighborhood pricing only needs the address text; radius pricing needs coordinates.
	const canQuoteFreight = hasCoordinates || (neighborhoodDelivery !== null && address !== null);

	useEffect(() => {
		if (deliveryMethod !== "delivery" || !address || !canQuoteFreight) return;
		simulateFreight({
			data: {
				latitude: address.latitude ?? undefined,
				longitude: address.longitude ?? undefined,
				neighborhood: address.neighborhood,
				slug,
				unitId,
				zipCode: address.zipCode,
			},
		});
	}, [address, canQuoteFreight, deliveryMethod, simulateFreight, slug, unitId]);

	const deliveryFee =
		deliveryMethod === "pickup"
			? 0
			: canQuoteFreight && freight
				? Number(freight.deliveryFee)
				: unitDeliveryFee;
	const blockedByFreight =
		deliveryMethod === "delivery" && canQuoteFreight && (isSimulatingFreight || !!freightError);
	const discountCents = Number(appliedCoupon?.discountCents ?? 0);
	const embeddedFeeTotalCents = Number(feeQuote?.embeddedFeeTotalCents ?? 0);
	const subtotalAfterCoupon = Math.max(0, subtotal - discountCents);
	const appliedCashbackCents = Math.min(cashbackRedeemCents, subtotalAfterCoupon);
	const appliedLoyaltyPoints = Math.min(loyaltyRedeemPoints, subtotalAfterCoupon - appliedCashbackCents);
	const remainingSubtotal = subtotalAfterCoupon - appliedCashbackCents - appliedLoyaltyPoints;
	const quoteDiscountCents = subtotal - remainingSubtotal;
	// SimIntPay prices the buyer total from the merchant base; the checkout never sums fees itself.
	// Until the quote returns, show the embedded-fee price like the subtotal row does.
	const pendingEmbeddedFeeCents = Math.max(0, cartDisplayTotalCents(items) - subtotal);
	const total = Number(
		feeQuote?.totalAmountCents ?? remainingSubtotal + pendingEmbeddedFeeCents + deliveryFee,
	);

	useEffect(() => {
		if (items.length === 0 || !slug) return;
		quoteFees({
			data: {
				deliveryFeeCents: deliveryFee,
				discountCents: quoteDiscountCents,
				items: items.map(item => ({
					options: item.options.map(option => ({ optionId: option.optionId, quantity: option.quantity })),
					quantity: item.quantity,
					unitProductId: item.id,
				})),
				slug,
				unitSlug,
			},
		});
	}, [deliveryFee, items, quoteDiscountCents, quoteFees, slug, unitSlug]);

	async function handleApplyCoupon() {
		if (!couponInput.trim()) return;
		setCouponError(null);
		setIsValidating(true);
		try {
			const result = await postPublicCouponsValidate({
				code: couponInput.trim(),
				orderSubtotal: subtotal,
				slug,
				unitId,
			});
			onSetCoupon({ ...result, code: couponInput.trim().toUpperCase() });
		} catch {
			setCouponError(t("store.checkout.order.couponError"));
			onSetCoupon(null);
		} finally {
			setIsValidating(false);
		}
	}

	return (
		<div className="space-y-5">
			<section className="divide-y divide-border/70">
				{items.map(item => (
					<CheckoutItemRow item={item} key={item.lineKey} onEdit={onEditItem} />
				))}
			</section>

			{availableMethods.length > 0 && (
				<section className="space-y-2">
					<span className="font-semibold text-sm">{t("store.checkout.order.deliveryMethod")}</span>
					<div className="grid grid-cols-2 gap-2">
						{(["delivery", "pickup"] as DeliveryMethod[]).map(method => (
							<Button
								className="w-full disabled:border-border disabled:bg-muted disabled:text-muted-foreground disabled:opacity-60"
								disabled={!availableMethods.includes(method)}
								key={method}
								onClick={() => onChangeDeliveryMethod(method)}
								type="button"
								variant={deliveryMethod === method ? "default" : "outline"}
							>
								{t(`store.checkout.order.${method}`)}
							</Button>
						))}
					</div>
				</section>
			)}

			{deliveryMethod === "delivery" && (
				<section className="space-y-2">
					<span className="font-semibold text-sm">
						{t("store.checkout.order.deliveryAddress")} <span className="text-destructive">*</span>
					</span>
					{address ? (
						<>
							<div className="rounded-lg border border-border bg-muted/30 p-3 text-sm">
								<div className="flex items-start justify-between gap-3">
									<div>
										<p className="font-medium">
											{address.addressLine}, {address.number}
										</p>
										{address.complement && <p className="text-muted-foreground">{address.complement}</p>}
										<p className="text-muted-foreground">
											{[address.neighborhood, address.city, address.state].filter(Boolean).join(", ")}
										</p>
									</div>
									<Button
										className="shrink-0 border-primary/30 bg-primary/10 text-primary hover:bg-primary/20"
										onClick={onOpenAddressSelector}
										size="sm"
										type="button"
										variant="outline"
									>
										{t("store.checkout.address.change")}
									</Button>
								</div>
								{canQuoteFreight && (
									<p className="mt-2 text-muted-foreground text-xs">
										{isSimulatingFreight && t("store.checkout.order.freightCalculating")}
										{!isSimulatingFreight &&
											!freightError &&
											freightEta &&
											t("store.checkout.order.freightEta", { range: freightEta })}
									</p>
								)}
							</div>
							{!isSimulatingFreight && freightError && (
								<Alert className="flex items-start gap-3 p-4" role="alert">
									<LuTriangleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-destructive" />
									<div className="space-y-1">
										<p className="font-semibold text-destructive">
											{t("store.checkout.order.freightUnavailableTitle")}
										</p>
										<p className="text-foreground/80">{t("store.checkout.order.freightUnavailable")}</p>
									</div>
								</Alert>
							)}
						</>
					) : (
						<>
							<Button className="w-full" onClick={onOpenAddressCreator} type="button" variant="outline">
								{t("store.checkout.address.add")}
							</Button>
							<p className="text-destructive text-xs">Endereço obrigatório para fazer o pedido.</p>
						</>
					)}
				</section>
			)}

			{deliveryMethod === "pickup" && (
				<section className="flex items-start gap-3 rounded-lg border-2 border-primary/60 bg-primary/10 p-4 text-sm">
					<LuStore aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-primary" />
					<div className="space-y-1">
						{!availableMethods.includes("delivery") && (
							<p className="font-bold text-base text-foreground">
								{t("store.checkout.order.pickupOnlyTitle")}
							</p>
						)}
						<p className="text-foreground">{t("store.checkout.order.pickupDetails")}</p>
						<PickupAddress unit={unit} />
					</div>
				</section>
			)}

			<section className="space-y-2">
				<span className="font-semibold text-sm">{t("store.checkout.order.coupon")}</span>
				{appliedCoupon ? (
					<div className="flex items-center justify-between rounded-md border border-success/30 bg-success/10 px-3 py-2 text-sm">
						<span className="font-mono font-semibold text-success">{appliedCoupon.code}</span>
						<Button
							onClick={() => {
								onSetCoupon(null);
								setCouponInput("");
							}}
							size="sm"
							type="button"
							variant="outline"
						>
							{t("store.checkout.order.couponRemove")}
						</Button>
					</div>
				) : (
					<div className="flex gap-2">
						<Input
							onChange={event => setCouponInput(event.currentTarget.value.toUpperCase())}
							placeholder={t("store.checkout.order.couponPlaceholder")}
							value={couponInput}
						/>
						<Button
							disabled={!couponInput.trim() || isValidating}
							onClick={handleApplyCoupon}
							type="button"
							variant="outline"
						>
							{isValidating
								? t("store.checkout.order.couponApplying")
								: t("store.checkout.order.couponApply")}
						</Button>
					</div>
				)}
				{couponError && <p className="text-destructive text-sm">{couponError}</p>}
			</section>

			{cashbackBalanceCents > 0 && (
				<section className="flex items-center justify-between gap-3 rounded-md border border-border bg-muted/30 p-3 text-sm">
					<span>
						{t("store.checkout.order.cashbackBalance", { amount: formatMoney(cashbackBalanceCents / 100) })}
					</span>
					<Button
						onClick={() =>
							onChangeCashbackRedeem(
								cashbackRedeemCents > 0 ? 0 : Math.min(cashbackBalanceCents, subtotalAfterCoupon),
							)
						}
						size="sm"
						type="button"
						variant={cashbackRedeemCents > 0 ? "default" : "outline"}
					>
						{cashbackRedeemCents > 0
							? t("store.checkout.order.cashbackRemove")
							: t("store.checkout.order.cashbackUse")}
					</Button>
				</section>
			)}

			{loyaltyBalancePoints > 0 && (
				<section className="flex items-center justify-between gap-3 rounded-md border border-border bg-muted/30 p-3 text-sm">
					<span>
						{t("store.checkout.order.loyaltyBalance", {
							amount: formatMoney(loyaltyBalancePoints / 100),
							points: loyaltyBalancePoints,
						})}
					</span>
					<Button
						onClick={() =>
							onChangeLoyaltyRedeem(
								loyaltyRedeemPoints > 0
									? 0
									: Math.min(loyaltyBalancePoints, subtotalAfterCoupon - appliedCashbackCents),
							)
						}
						size="sm"
						type="button"
						variant={loyaltyRedeemPoints > 0 ? "default" : "outline"}
					>
						{loyaltyRedeemPoints > 0
							? t("store.checkout.order.loyaltyRemove")
							: t("store.checkout.order.loyaltyUse")}
					</Button>
				</section>
			)}

			<section className="space-y-2 border-border border-t pt-4 text-sm">
				{feeQuoteError && <p className="text-destructive">{t("store.checkout.order.feesError")}</p>}
				<div className="flex justify-between">
					<span className="text-muted-foreground">{t("store.checkout.order.itemsSubtotal")}</span>
					<span>
						{formatMoney((feeQuote ? subtotal + embeddedFeeTotalCents : cartDisplayTotalCents(items)) / 100)}
					</span>
				</div>
				{feeQuote && Number(feeQuote.visibleFeeTotalCents) > 0 && (
					<CheckoutFees
						fees={feeQuote.fees.filter(fee => fee.displayMode !== "embedded")}
						totalCents={Number(feeQuote.visibleFeeTotalCents)}
					/>
				)}
				{deliveryMethod === "delivery" && (
					<div className="flex justify-between">
						<span className="text-muted-foreground">{t("store.cart.deliveryFee")}</span>
						<span>
							{isSimulatingFreight
								? t("store.checkout.order.freightCalculating")
								: neighborhoodDelivery &&
										!address &&
										neighborhoodDelivery.minFee !== neighborhoodDelivery.maxFee
									? t("store.chooseUnit.deliveryFeeRange", {
											max: formatMoney(Number(neighborhoodDelivery.maxFee) / 100),
											min: formatMoney(Number(neighborhoodDelivery.minFee) / 100),
										})
									: formatMoney(deliveryFee / 100)}
						</span>
					</div>
				)}
				{discountCents > 0 && (
					<div className="flex justify-between text-success">
						<span>{t("store.checkout.order.discount")}</span>
						<span>−{formatMoney(discountCents / 100)}</span>
					</div>
				)}
				{appliedCashbackCents > 0 && (
					<div className="flex justify-between text-success">
						<span>{t("store.checkout.order.cashbackRedeemed")}</span>
						<span>−{formatMoney(appliedCashbackCents / 100)}</span>
					</div>
				)}
				{appliedLoyaltyPoints > 0 && (
					<div className="flex justify-between text-success">
						<span>{t("store.checkout.order.loyaltyRedeemed")}</span>
						<span>−{formatMoney(appliedLoyaltyPoints / 100)}</span>
					</div>
				)}
				<div className="flex justify-between border-border border-t pt-3 font-bold text-base">
					<span>{t("store.checkout.order.total")}</span>
					<span>{formatMoney(total / 100)}</span>
				</div>
			</section>

			{unit?.isOpenNow === false && (
				<p className="text-center text-destructive text-sm">{t("store.checkout.order.unitClosed")}</p>
			)}

			<Button
				className="w-full"
				disabled={
					isPending ||
					isQuotingFees ||
					!!feeQuoteError ||
					!feeQuote ||
					blockedByFreight ||
					unit?.isOpenNow === false ||
					(deliveryMethod === "delivery" && !address)
				}
				onClick={() => onSubmit(total)}
				type="button"
			>
				{isPending ? t("store.checkout.order.placing") : t("store.checkout.order.place")}
			</Button>
		</div>
	);
}
