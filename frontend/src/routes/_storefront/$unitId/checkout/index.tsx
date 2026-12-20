import { getCheckoutAttribution } from "@/lib/attribution";
import { getOrigin } from "@/lib/utm";
import { onMetaPixelReady, trackMetaEvent } from "@/lib/meta-pixel";
import { useCartImages } from "@/hooks/use-cart-images";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, Navigate, redirect, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AddressFormModal, type AddressValue, toAddressRequestData } from "@/components/address";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Skeleton } from "@/components/ui/Skeleton";
import {
	getCustomerOrder,
	getCustomersMeQueryOptions,
	getPublicUnitsByUnitSlugMenuQueryOptions,
	getPublicUnitsQueryOptions,
	type PostCustomersMe200,
	useDeleteCustomersMeAddressesByAddressId,
	usePatchCustomersMeAddressesByAddressId,
	useGetCashbackMe,
	useGetLoyaltyMe,
	usePatchCustomersMe,
	usePostCustomersMeAddresses,
	usePostOrders,
} from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { slug } from "@/lib/variant";
import {
	type AppliedCoupon,
	cartTotalCents,
	type DeliveryMethod,
	showAlert,
	mapSessionUser,
	useAuthStore,
	useCartStore,
	useCouponStore,
	useDeliveryMethodStore,
} from "@/stores";
import { ProductDetailsModal } from "../components";
import {
	AddressSelectorModal,
	IdentifyForm,
	OrderReview,
	PaymentStep,
} from "./components";

type Step = "identify" | "review" | "payment";

function CheckoutPage() {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const { unitId: unitSlug } = Route.useParams();
	const identified = useAuthStore(state => state.isAuthenticated);
	const setUser = useAuthStore(state => state.setUser);
	const user = useAuthStore(state => state.user);
	const cartItems = useCartStore(state => state.items);
	const clearCart = useCartStore(state => state.clear);
	const getCheckoutIdempotencyKey = useCartStore(state => state.getCheckoutIdempotencyKey);

	const [savedCustomer, setSavedCustomer] = useState<PostCustomersMe200 | null>(null);
	const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
	const [addressModalOpen, setAddressModalOpen] = useState(false);
	const [addressCreateModalOpen, setAddressCreateModalOpen] = useState(false);
	const [editingAddress, setEditingAddress] = useState<PostCustomersMe200["addresses"][number] | null>(null);
	const [editingLineKey, setEditingLineKey] = useState<string | null>(null);
	const getMethod = useDeliveryMethodStore(state => state.getMethod);
	const setStoredMethod = useDeliveryMethodStore(state => state.setMethod);
	const getStoredCoupon = useCouponStore(state => state.getCoupon);
	const setStoredCoupon = useCouponStore(state => state.setCoupon);
	const { data: units, isPending: loadingUnits } = useQuery(getPublicUnitsQueryOptions({ slug: slug ?? "" }));
	const unit = units?.find(u => u.slug === unitSlug);
	const unitId = unit?.id ?? "";
	const { data: menu } = useQuery(getPublicUnitsByUnitSlugMenuQueryOptions(unitSlug, { slug: slug ?? "" }));
	useCartImages(unitId, menu);
	const availableMethods = unit?.deliveryMethods ?? ["delivery"];
	// Subscribe to the persisted choice so it resolves once the unit loads after a reload.
	useDeliveryMethodStore(state => state.methods[unitId]);
	const resolvedDeliveryMethod = getMethod(unitId, availableMethods);
	const [appliedCoupon, setAppliedCoupon] = useState<AppliedCoupon | null>(() => getStoredCoupon(unitId));
	const [cashbackRedeemCents, setCashbackRedeemCents] = useState(0);
	const [loyaltyRedeemPoints, setLoyaltyRedeemPoints] = useState(0);
	const [placedOrder, setPlacedOrder] = useState<{ id: string; totalCents: number } | null>(null);
	// Total the buyer agreed to at review; the order itself is only created once they try to pay.
	const [quotedTotalCents, setQuotedTotalCents] = useState<number | null>(null);
	const orderRequestRef = useRef<Promise<{ id: string; totalCents: number }> | null>(null);
	const editingItem = cartItems.find(item => item.lineKey === editingLineKey) ?? null;
	const editingMenuItem = editingItem
		? (menu?.flatMap(section => section.items).find(item => item.id === editingItem.id) ?? null)
		: null;

	useEffect(() => {
		setAppliedCoupon(getStoredCoupon(unitId));
	}, [getStoredCoupon, unitId]);

	const createAddress = usePostCustomersMeAddresses({
		// Customer response is stored locally after submit. Avoid Kubb's broad
		// "Customers" mutation invalidation causing an unnecessary GET during checkout.
		mutation: { mutationKey: ["checkout-address"] },
	});
	const { mutateAsync: placeOrder, isPending: isPlacingOrder } = usePostOrders();
	const { mutateAsync: updateCustomer, isPending: isSavingIdentity } = usePatchCustomersMe();
	const deleteAddress = useDeleteCustomersMeAddressesByAddressId();
	const updateAddress = usePatchCustomersMeAddressesByAddressId();

	const { data: existingCustomer, isLoading: loadingCustomer } = useQuery({
		...getCustomersMeQueryOptions({ slug: slug ?? "" }),
		enabled: identified && !!slug,
		// Profile cannot change while this screen is open. Fetch once, then keep its
		// result through component remounts; POST /customers/me returns saved profile.
		gcTime: Number.POSITIVE_INFINITY,
		refetchOnMount: false,
		refetchOnReconnect: false,
		refetchOnWindowFocus: false,
		retry: false,
		staleTime: Number.POSITIVE_INFINITY,
	});

	const { data: cashbackData } = useGetCashbackMe(
		{ slug: slug ?? "" },
		{ query: { enabled: identified && !!slug && !!unit?.loyaltyEnabled } },
	);
	const cashbackBalanceCents = unit?.loyaltyEnabled ? Number(cashbackData?.balanceCents ?? 0) : 0;

	const { data: loyaltyData } = useGetLoyaltyMe(
		{ slug: slug ?? "" },
		{ query: { enabled: identified && !!slug && !!unit?.loyaltyEnabled } },
	);
	const loyaltyBalancePoints = unit?.loyaltyEnabled ? Number(loyaltyData?.balancePoints ?? 0) : 0;

	const activeCustomer = savedCustomer ?? existingCustomer ?? null;
	const addresses: PostCustomersMe200["addresses"] = activeCustomer?.addresses ?? [];
	const savedAddress =
		addresses.find(address => address.id === selectedAddressId) ??
		addresses.find(address => address.isDefault) ??
		null;
	const reviewStep: Step = !identified || loadingCustomer ? "identify" : "review";

	const step: Step = placedOrder || quotedTotalCents !== null ? "payment" : reviewStep;

	useEffect(() => onMetaPixelReady(() => {
		if (!unit || cartItems.length === 0 || placedOrder || unit.id !== useCartStore.getState().unitId) return;
		if (useCartStore.getState().checkoutTracked) return;
		const key = getCheckoutIdempotencyKey();
		if (trackMetaEvent("InitiateCheckout", {
			content_ids: cartItems.map(item => item.productId), content_type: "product",
			contents: cartItems.map(item => ({ id: item.productId, quantity: item.quantity })),
			currency: "BRL", num_items: cartItems.reduce((sum, item) => sum + item.quantity, 0),
			value: cartTotalCents(cartItems) / 100,
		}, `checkout_${key}`)) useCartStore.getState().markCheckoutTracked();
	}), [cartItems, getCheckoutIdempotencyKey, placedOrder, unit]);

	function handleChangeDeliveryMethod(method: DeliveryMethod) {
		setStoredMethod(unitId, method);
	}

	function handleSetCoupon(coupon: AppliedCoupon | null) {
		setAppliedCoupon(coupon);
		setStoredCoupon(unitId, coupon);
	}

	function handleAddressSubmit(address: AddressValue) {
		if (editingAddress) {
			updateAddress.mutate(
				{ addressId: editingAddress.id, data: toAddressRequestData(address) },
				{
					onError: () => void showAlert(t("store.account.profile.addressSaveError")),
					onSuccess: data => {
						setSavedCustomer(current =>
							current
								? {
										...current,
										addresses: current.addresses.map(item => (item.id === data.id ? { ...item, ...data } : item)),
									}
								: current,
						);
						setEditingAddress(null);
					},
				},
			);
			return;
		}
		createAddress.mutate(
			{ data: { ...toAddressRequestData(address), slug: slug ?? "" } },
			{
				onError: () => void showAlert(t("store.checkout.payment.identity.error")),
				onSuccess: data => {
					setSavedCustomer(data);
					setSelectedAddressId(data.addresses.find(address => address.isDefault)?.id ?? null);
					setAddressModalOpen(false);
					setAddressCreateModalOpen(false);
				},
			},
		);
	}

	function buildOrderData() {
		const subtotalAfterCoupon = Math.max(0, cartTotalCents(cartItems) - Number(appliedCoupon?.discountCents ?? 0));
		const appliedCashbackCents = Math.min(cashbackRedeemCents, subtotalAfterCoupon);
		const appliedLoyaltyPoints = Math.min(loyaltyRedeemPoints, subtotalAfterCoupon - appliedCashbackCents);
		return {
			addressId: resolvedDeliveryMethod === "delivery" ? savedAddress?.id : null,
			couponCode: appliedCoupon?.code,
			deliveryMethod: resolvedDeliveryMethod,
			idempotencyKey: getCheckoutIdempotencyKey(),
			marketingAttribution: getCheckoutAttribution(),
			origin: getOrigin(),
			items: cartItems.map(item => ({
				note: item.note || undefined,
				options: item.options.map(option => ({
					optionId: option.optionId,
					quantity: option.quantity,
				})),
				quantity: item.quantity,
				unitProductId: item.id,
			})),
			redeemCashbackCents: appliedCashbackCents > 0 ? appliedCashbackCents : undefined,
			redeemLoyaltyPoints: appliedLoyaltyPoints > 0 ? appliedLoyaltyPoints : undefined,
			slug: slug ?? "",
			unitSlug,
		};
	}

	function showOrderError(error: unknown) {
		void showAlert(
			(error as { data?: { error?: string } }).data?.error === "UNIT_CLOSED"
				? t("store.checkout.order.unitClosed")
				: t("store.checkout.order.error"),
		);
	}

	/** Review submit: free orders are created at once; paid ones only move to the payment step and wait for a real payment attempt. */
	function handlePlaceOrder(totalCents: number) {
		if ((resolvedDeliveryMethod === "delivery" && !savedAddress) || cartItems.length === 0)
			return;
		if (totalCents > 0) {
			setQuotedTotalCents(totalCents);
			return;
		}
		placeOrder({ data: buildOrderData() }).then(
			order => void navigate({ params: { orderId: order.id }, to: "/orders/$orderId" }).then(clearCart),
			showOrderError,
		);
	}

	/**
	 * Creates the order on the first payment attempt (the backend reuses an identical recent unpaid one).
	 * Rejects with PRICE_CHANGED when the stored total differs from the one the buyer saw.
	 */
	function ensureOrder(): Promise<string> {
		if (placedOrder) return Promise.resolve(placedOrder.id);
		orderRequestRef.current ??= placeOrder({ data: buildOrderData() })
			.then(order => ({ id: order.id, totalCents: Number(order.total) }))
			.finally(() => {
				orderRequestRef.current = null;
			});
		return orderRequestRef.current.then(order => {
			setPlacedOrder(order);
			if (quotedTotalCents !== null && order.totalCents !== quotedTotalCents)
				throw { data: { description: t("store.checkout.payment.card.errors.PRICE_CHANGED"), error: "PRICE_CHANGED" } };
			return order.id;
		}, error => {
			showOrderError(error);
			throw { data: { error: "ORDER_FAILED", handled: true } };
		});
	}

	/** SimIntPay repriced the order (QUOTE_CHANGED): show the stored total before the buyer confirms again. */
	async function handlePriceChanged() {
		if (!placedOrder) return;
		const order = await getCustomerOrder(placedOrder.id, slug ?? "");
		setPlacedOrder({ id: order.id, totalCents: Number(order.total) });
	}

	function handlePaymentConfirmed() {
		if (!placedOrder) return;
		void navigate({
			params: { orderId: placedOrder.id },
			to: "/orders/$orderId",
		}).then(clearCart);
	}

	async function handleIdentitySubmit(value: { cpf: string; name: string; phone: string }) {
		try {
			const { error } = await authClient.updateUser({ name: value.name });
			if (error) throw error;
			const customer = await updateCustomer({ data: { cpf: value.cpf, phone: value.phone, slug: slug ?? "" } });
			setSavedCustomer(customer);
			const session = await authClient.getSession({ query: { disableCookieCache: true } });
			if (session.data?.user) setUser(mapSessionUser(session.data.user));
		} catch {
			void showAlert(t("store.checkout.payment.identity.error"));
		}
	}

	const isPendingOrder = isPlacingOrder;

	if (cartItems.length === 0) {
		return <Navigate params={{ unitId: unitSlug }} replace to="/$unitId" />;
	}

	if (loadingUnits || (identified && loadingCustomer)) {
		return (
			<Container className="max-w-lg space-y-6 py-8">
				<Skeleton className="h-5 w-28" />
				<div className="space-y-3">
					<Skeleton className="h-8 w-64 max-w-full" />
					<Skeleton className="h-4 w-full" />
				</div>
				<div className="space-y-4 rounded-xl border border-border p-5">
					<Skeleton className="h-12 w-full" />
					<Skeleton className="h-12 w-full" />
					<Skeleton className="h-12 w-full" />
					<Skeleton className="h-10 w-full" />
				</div>
			</Container>
		);
	}

	return (
		<Container className="max-w-lg space-y-6 py-8">
			{step !== "payment" && (
				<Link className="text-primary text-sm" params={{ unitId: unitSlug }} to="/$unitId">
					← {t("store.checkout.back")}
				</Link>
			)}

			{step === "identify" && (
				<>
					<SectionHeading
						subtitle={t("store.checkout.identify.subtitle")}
						title={t("store.checkout.identify.title")}
					/>
					<IdentifyForm unitSlug={unitSlug} />
				</>
			)}

			{step === "review" && (
				<>
					<SectionHeading
						subtitle={t("store.checkout.order.subtitle")}
						title={t("store.checkout.order.title")}
					/>
					<OrderReview
						address={savedAddress}
						appliedCoupon={appliedCoupon}
						availableMethods={availableMethods}
						cashbackBalanceCents={cashbackBalanceCents}
						cashbackRedeemCents={cashbackRedeemCents}
						deliveryMethod={resolvedDeliveryMethod}
						isPending={isPendingOrder}
						items={cartItems}
						loyaltyBalancePoints={loyaltyBalancePoints}
						loyaltyRedeemPoints={loyaltyRedeemPoints}
						onChangeCashbackRedeem={setCashbackRedeemCents}
						onChangeDeliveryMethod={handleChangeDeliveryMethod}
						onChangeLoyaltyRedeem={setLoyaltyRedeemPoints}
						onEditItem={item => setEditingLineKey(item.lineKey)}
						onOpenAddressCreator={() => setAddressCreateModalOpen(true)}
						onOpenAddressSelector={() => setAddressModalOpen(true)}
						onSetCoupon={handleSetCoupon}
						onSubmit={handlePlaceOrder}
						slug={slug ?? ""}
						subtotal={cartTotalCents(cartItems)}
						unit={unit}
						unitDeliveryFee={Number(unit?.deliveryFee ?? 0)}
						unitId={unitId}
						unitSlug={unitSlug}
					/>
				</>
			)}

			{step === "payment" && (placedOrder || quotedTotalCents !== null) && (
				<>
					<SectionHeading
						subtitle={t("store.checkout.payment.subtitle")}
						title={t("store.checkout.payment.title")}
					/>
					<PaymentStep
						amountCents={placedOrder?.totalCents ?? quotedTotalCents ?? 0}
						customerCpf={activeCustomer?.cpf ?? null}
						customerName={user?.name ?? ""}
						customerPhone={activeCustomer?.phone ?? null}
						isSavingIdentity={isSavingIdentity}
						onConfirmed={handlePaymentConfirmed}
						onIdentitySubmit={handleIdentitySubmit}
						onPriceChanged={handlePriceChanged}
						ensureOrder={ensureOrder}
						slug={slug ?? ""}
					/>
				</>
			)}

			<AddressSelectorModal
				addresses={addresses}
				isOpen={addressModalOpen}
				onClose={() => setAddressModalOpen(false)}
				onCreate={() => {
					setAddressCreateModalOpen(true);
				}}
				onDelete={addressId =>
					deleteAddress.mutate(
						{ addressId },
						{
							onError: () => void showAlert(t("store.account.profile.addressDeleteError")),
							onSuccess: () => {
								setSavedCustomer(current =>
									current
										? { ...current, addresses: current.addresses.filter(address => address.id !== addressId) }
										: current,
								);
								if (selectedAddressId === addressId) setSelectedAddressId(null);
							},
						},
					)
				}
				onEdit={setEditingAddress}
				onSelect={address => {
					setSelectedAddressId(address.id);
					setAddressModalOpen(false);
				}}
			/>
			<AddressFormModal
				address={editingAddress}
				isOpen={addressCreateModalOpen || editingAddress !== null}
				isSaving={createAddress.isPending || updateAddress.isPending}
				isSubmodal={addressModalOpen}
				onClose={() => {
					setAddressCreateModalOpen(false);
					setEditingAddress(null);
				}}
				onSubmit={handleAddressSubmit}
			/>
			<ProductDetailsModal
				editingItem={editingItem}
				item={editingMenuItem}
				onClose={() => setEditingLineKey(null)}
				unitId={unitId}
			/>
		</Container>
	);
}

export const Route = createFileRoute("/_storefront/$unitId/checkout/")({
	beforeLoad: ({ params }) => {
		if (useCartStore.getState().items.length === 0) {
			throw redirect({ params: { unitId: params.unitId }, replace: true, to: "/$unitId" });
		}
	},
	component: CheckoutPage,
});
