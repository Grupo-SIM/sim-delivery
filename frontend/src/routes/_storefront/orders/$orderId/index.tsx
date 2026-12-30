import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	LuBike,
	LuCheck,
	LuChefHat,
	LuCircleAlert,
	LuCircleCheck,
	LuCircleX,
	LuClock3,
	LuPackageCheck,
	LuShoppingBag,
} from "react-icons/lu";
import { Container } from "@/components/ui/Container";
import { ErrorState } from "@/components/ui/ErrorState";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Skeleton } from "@/components/ui/Skeleton";
import { useGetCustomerOrder } from "@/lib/api";
import { formatMoney } from "@/lib/formatMoney";
import { slug } from "@/lib/variant";

import { OrderDeliveryEstimate, OrderPayment, OrderPickupAddress } from "./components";

function formatStatusTime(value?: string) {
	if (!value) return null;
	return new Intl.DateTimeFormat("pt-BR", {
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		month: "2-digit",
	}).format(new Date(value));
}

const CLOSED_COPY = {
	cancelado: {
		description: "store.checkout.tracking.cancelledDescription",
		title: "store.checkout.tracking.cancelled",
	},
	falta_de_pagamento: {
		description: "store.checkout.tracking.status.falta_de_pagamentoDescription",
		title: "store.checkout.tracking.status.falta_de_pagamento",
	},
} as const;

const STATUS_COPY = {
	em_preparo: {
		description: "store.checkout.tracking.status.em_preparoDescription",
		icon: LuChefHat,
		title: "store.checkout.tracking.status.em_preparo",
	},
	entregue: {
		description: "store.checkout.tracking.status.entregueDescription",
		icon: LuCircleCheck,
		title: "store.checkout.tracking.status.entregue",
	},
	problema: {
		description: "store.checkout.tracking.status.problemaDescription",
		icon: LuCircleAlert,
		title: "store.checkout.tracking.status.problema",
	},
	pronto: {
		description: "store.checkout.tracking.status.prontoDeliveryDescription",
		icon: LuPackageCheck,
		title: "store.checkout.tracking.status.pronto",
	},
	recebido: {
		description: "store.checkout.tracking.status.recebidoDescription",
		icon: LuCheck,
		title: "store.checkout.tracking.status.recebido",
	},
	retirado: {
		description: "store.checkout.tracking.status.retiradoDescription",
		icon: LuCircleCheck,
		title: "store.checkout.tracking.status.retirado",
	},
	saiu_para_entrega: {
		description: "store.checkout.tracking.status.saiu_para_entregaDescription",
		icon: LuBike,
		title: "store.checkout.tracking.status.saiu_para_entrega",
	},
} as const;

const TRACKING_THANKS_KEY_PREFIX = "order-tracking-thanks:";

/** True only on the first display of this order's tracking screen in this device. */
function useFirstDisplayThanks(orderId: string, ready: boolean) {
	const [showThanks, setShowThanks] = useState(false);
	useEffect(() => {
		if (!ready) return;
		const key = `${TRACKING_THANKS_KEY_PREFIX}${orderId}`;
		try {
			if (window.localStorage.getItem(key)) return;
			window.localStorage.setItem(key, "1");
		} catch {
			// Storage unavailable: still show the thanks once for this view.
		}
		setShowThanks(true);
	}, [orderId, ready]);
	return showThanks;
}

function OrderTrackingPage() {
	const { t } = useTranslation();
	const { orderId } = Route.useParams();
	const { data: order, isPending } = useGetCustomerOrder(orderId, slug ?? "");
	const canThank =
		Boolean(order) && !["awaiting_payment", "cancelado", "falta_de_pagamento"].includes(order?.status ?? "");
	const showThanks = useFirstDisplayThanks(orderId, canThank);

	if (isPending) {
		return (
			<Container className="max-w-lg space-y-5 py-10">
				<Skeleton className="h-20 w-2/3" />
				<Skeleton className="h-72 w-full" />
			</Container>
		);
	}

	if (!order) {
		return (
			<Container className="max-w-lg space-y-6 py-10">
				<ErrorState title={t("store.checkout.tracking.empty")} />
				<Link className="block text-center text-primary text-sm underline" to="/orders">
					{t("store.checkout.tracking.back")}
				</Link>
			</Container>
		);
	}

	const stages =
		order.deliveryMethod === "delivery"
			? ["recebido", "em_preparo", "pronto", "saiu_para_entrega", "entregue"]
			: ["recebido", "em_preparo", "pronto", "entregue"];
	const eventByStatus = new Map(order.statusEvents.map(event => [event.status, event.createdAt]));
	const lastFlowStatus = [...order.statusEvents]
		.reverse()
		.find(event => stages.includes(event.status))?.status;
	const stageIndex = stages.indexOf(order.status === "problema" ? (lastFlowStatus ?? "") : order.status);
	const current =
		STATUS_COPY[
			order.deliveryMethod === "pickup" && order.status === "entregue"
				? "retirado"
				: (order.status as keyof typeof STATUS_COPY)
		];
	const CurrentIcon = current?.icon ?? LuClock3;
	const currentDescription =
		order.status === "pronto" && order.deliveryMethod === "pickup"
			? t("store.checkout.tracking.status.prontoPickupDescription")
			: current
				? t(current.description)
				: t("store.checkout.tracking.status.awaiting_paymentDescription");
	const phaseDeadline = order.estimatedStatusCompletionAt
		? new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" }).format(
				new Date(order.estimatedStatusCompletionAt),
			)
		: null;
	const isProblem = order.status === "problema";
	const closed = CLOSED_COPY[order.status as keyof typeof CLOSED_COPY];

	return (
		<Container className="max-w-lg space-y-6 py-8">
			<SectionHeading
				subtitle={
					<>
						{t("store.checkout.tracking.identifier", { number: order.displayNumber })}
						<br />
						{t("store.checkout.tracking.deliveryCode", { code: order.deliveryCode })}
					</>
				}
				title={t("store.checkout.tracking.title")}
			/>

			{showThanks && (
				<div
					className="fade-in slide-in-from-bottom-2 animate-in rounded-lg border border-primary/30 bg-primary/5 p-4 text-center duration-500"
					role="status"
				>
					<p className="font-semibold">{t("store.checkout.tracking.thankYou")}</p>
					<p className="text-muted-foreground text-sm">{t("store.checkout.tracking.thankYouDescription")}</p>
				</div>
			)}

			{closed ? (
				<div className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-5">
					<LuCircleX className="size-7 text-destructive" />
					<p className="font-semibold">{t(closed.title)}</p>
					<p className="text-muted-foreground text-sm">{order.cancelReason || t(closed.description)}</p>
				</div>
			) : (
				<>
					<div
						className={`fade-in slide-in-from-bottom-2 flex animate-in items-start gap-3 rounded-lg border p-5 duration-500 ${
							isProblem ? "border-destructive/40 bg-destructive/5" : "border-primary/30 bg-primary/5"
						}`}
					>
						<CurrentIcon
							className={`mt-0.5 size-6 ${isProblem ? "text-destructive" : "animate-pulse text-primary"}`}
						/>
						<div className="space-y-1">
							<p className="font-semibold">
								{current ? t(current.title) : t("store.checkout.tracking.status.awaiting_payment")}
							</p>
							<p className="text-muted-foreground text-sm">{currentDescription}</p>
							{isProblem && order.problemReason && (
								<div className="mt-3 border-destructive/20 border-t pt-3">
									<p className="font-semibold text-destructive text-xs uppercase tracking-wide">
										{t("store.checkout.tracking.problemReason")}
									</p>
									<p className="mt-1 text-foreground text-sm">{order.problemReason}</p>
								</div>
							)}
							<OrderDeliveryEstimate
								deliveryMethod={order.deliveryMethod}
								from={order.estimatedDeliveryFromAt}
								status={order.status}
								to={order.estimatedDeliveryToAt}
							/>
							{phaseDeadline && (
								<p className="font-medium text-primary text-sm">
									{t("store.checkout.tracking.phaseDeadline", { time: phaseDeadline })}
								</p>
							)}
						</div>
					</div>

					{order.status === "awaiting_payment" && (
						<OrderPayment amountCents={order.total} orderId={order.id} />
					)}

					<ol className="space-y-0 rounded-lg border border-border bg-card p-5 text-card-foreground">
						{stages.map((status, index) => {
							const copy =
								STATUS_COPY[
									order.deliveryMethod === "pickup" && status === "entregue"
										? "retirado"
										: (status as keyof typeof STATUS_COPY)
								];
							const Icon = copy.icon;
							const complete = stageIndex >= index;
							const statusTime = complete ? formatStatusTime(eventByStatus.get(status)) : null;
							return (
								<li
									className="fade-in slide-in-from-left-2 flex animate-in gap-3 duration-500"
									key={status}
									style={{ animationDelay: `${index * 90}ms`, animationFillMode: "both" }}
								>
									<div className="flex flex-col items-center">
										<div
											className={`grid size-7 place-items-center rounded-full transition-all duration-500 ${complete ? "scale-105 bg-primary text-primary-foreground shadow-sm" : "bg-muted text-muted-foreground"}`}
										>
											<Icon className="size-4" />
										</div>
										{index < stages.length - 1 && (
											<div className={`h-10 w-px ${stageIndex > index ? "bg-primary" : "bg-border"}`} />
										)}
									</div>
									<div className="pt-0.5 pb-4">
										<p
											className={`font-medium text-sm ${complete ? "text-foreground" : "text-muted-foreground"}`}
										>
											{t(copy.title)}
										</p>
										{statusTime && <p className="mt-1 text-muted-foreground text-xs">{statusTime}</p>}
									</div>
								</li>
							);
						})}
					</ol>
				</>
			)}

			{(order.status === "entregue" || order.status === "retirado") && (
				<Link
					className="block rounded-lg border border-primary/30 bg-primary/5 p-4 text-center font-medium text-primary text-sm"
					params={{ unitId: order.unitSlug }}
					search={{ orderId }}
					to="/$unitId/rate"
				>
					{t("store.checkout.tracking.rate")}
				</Link>
			)}

			<section className="space-y-3 rounded-lg border border-border bg-card p-5 text-card-foreground">
				<div className="flex items-center justify-between">
					<div className="flex items-center gap-2 font-semibold">
						<LuShoppingBag className="size-4" /> {order.unitName}
					</div>
					<span className="font-semibold">{formatMoney(order.total / 100)}</span>
				</div>
				{order.deliveryMethod === "pickup" && <OrderPickupAddress unitSlug={order.unitSlug} />}
				<p className="font-medium text-sm">{t("store.checkout.tracking.items")}</p>
				<ul className="space-y-3 text-muted-foreground text-sm">
					{order.items.map(item => (
						<li className="flex items-center gap-3 [overflow-wrap:anywhere]" key={item.id}>
							{item.imageUrl ? (
								<img
									alt={item.productName}
									className="size-12 shrink-0 rounded-lg object-cover"
									loading="lazy"
									src={item.imageUrl}
								/>
							) : (
								<div aria-hidden className="grid size-12 shrink-0 place-items-center rounded-lg bg-muted">
									<LuShoppingBag className="size-5 text-muted-foreground" />
								</div>
							)}
							<div className="min-w-0">
								<p className="text-foreground">
									{item.quantity}x {item.productName}
								</p>
								{item.note && <p className="mt-0.5 text-xs">{item.note}</p>}
							</div>
						</li>
					))}
				</ul>
			</section>

			<p className="flex items-center justify-center gap-2 text-muted-foreground text-xs">
				<LuClock3 className="size-3" /> {t("store.checkout.tracking.refreshing")}
			</p>
		</Container>
	);
}

export const Route = createFileRoute("/_storefront/orders/$orderId/")({
	component: OrderTrackingPage,
});
