import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { LuCalendarX, LuLoaderCircle, LuRefreshCw } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Container } from "@/components/ui/Container";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { ErrorState } from "@/components/ui/ErrorState";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Skeleton } from "@/components/ui/Skeleton";
import { TextField } from "@/components/ui/TextField";
import { useAdminUnitScope } from "@/hooks/use-admin-unit-scope";
import { getOrdersQueryKey, useGetOrders, useGetUnits, usePostOrdersCloseDay } from "@/lib/api";
import { canAccessAllUnits } from "@/lib/staff-guard";
import { showToast, useAuthStore } from "@/stores";
import { DashboardDateRangePicker } from "../components/DashboardDateRangePicker";
import { AutoPrintControls, OrdersKanban, OriginMetrics } from "./components";
import { useOrderEvents } from "./use-order-events";

const KANBAN_STATUSES = [
	"awaiting_payment",
	"recebido",
	"em_preparo",
	"pronto",
	"saiu_para_entrega",
	"problema",
	"entregue",
	"retirado",
	"cancelado",
	"falta_de_pagamento",
] as const;

const KITCHEN_KANBAN_STATUSES = ["recebido", "em_preparo", "pronto"] as const;
const COURIER_KANBAN_STATUSES = ["pronto", "saiu_para_entrega", "problema", "entregue"] as const;

function getAvailableStatuses(role: string | null): readonly (typeof KANBAN_STATUSES)[number][] {
	if (role === "kitchen") return KITCHEN_KANBAN_STATUSES;
	if (role === "courier") return COURIER_KANBAN_STATUSES;
	return KANBAN_STATUSES;
}

function OrdersPage() {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const role = useAuthStore(state => state.role);
	const closeDay = usePostOrdersCloseDay();
	const [search, setSearch] = useState("");
	const [dateRange, setDateRange] = useState<{ endDate: string; startDate: string } | null>(null);
	const [origin, setOrigin] = useState<"" | "bio" | "instagram">("");
	const unitsQuery = useGetUnits();
	const { unitId } = useAdminUnitScope();
	const canViewAllUnits = canAccessAllUnits(role);
	const canCloseDay =
		role !== null && ["superAdmin", "owner", "unitOwner", "manager", "attendant"].includes(role);

	const originFilter = {
		...(origin === "bio" ? { utmContent: "link_in_bio", utmMedium: "social", utmSource: "ig" } : {}),
		...(origin === "instagram" ? { utmSource: "ig" } : {}),
	};
	const ordersQuery = useGetOrders({
		...(unitId ? { unitId } : {}),
		...(search.trim() ? { search: search.trim() } : {}),
		...originFilter,
		...(dateRange
			? {
					from: dateRange.startDate,
					to: dateRange.endDate,
				}
			: {}),
	});
	useOrderEvents(unitId);
	const availableStatuses = getAvailableStatuses(role);

	async function handleRefresh() {
		try {
			const results = await Promise.all([unitsQuery.refetch(), ordersQuery.refetch()]);
			const error = results.find(result => result.error)?.error;
			if (error) throw error;
			showToast(t("admin.orders.refresh.success"), "positive");
		} catch {
			showToast(t("admin.orders.refresh.error"), "negative");
		}
	}

	return (
		<Container
			className="scrollbar-themed flex h-full min-h-0 min-w-0 flex-col gap-6 overflow-y-auto py-6 sm:py-8 md:overflow-hidden"
			size="full"
		>
			<div className="flex shrink-0 flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
				<SectionHeading subtitle={t("admin.orders.subtitle")} title={t("admin.orders.title")} />
				<div className="flex gap-2">
					{canCloseDay && (
						<Button
							disabled={closeDay.isPending}
							onClick={() =>
								closeDay.mutate(undefined, {
									onError: () => showToast(t("admin.orders.closeDay.error"), "negative"),
									onSuccess: () => {
										showToast(t("admin.orders.closeDay.success"), "positive");
										void queryClient.invalidateQueries({ queryKey: getOrdersQueryKey() });
									},
								})
							}
							type="button"
							variant="outline"
						>
							<LuCalendarX aria-hidden className="size-4" />
							{t("admin.orders.closeDay.action")}
						</Button>
					)}
					<Button
						disabled={ordersQuery.isFetching}
						onClick={() => void handleRefresh()}
						type="button"
						variant="outline"
					>
						{ordersQuery.isFetching ? (
							<LuLoaderCircle aria-hidden className="size-4 animate-spin" />
						) : (
							<LuRefreshCw aria-hidden className="size-4" />
						)}
						{t("admin.orders.refresh.action")}
					</Button>
				</div>
			</div>

			<div className="flex shrink-0 flex-wrap items-start gap-4">
				<div className="min-w-56 flex-[2_1_14rem]">
					<TextField
						label={t("admin.orders.filter.search")}
						onValueChange={setSearch}
						placeholder={t("admin.orders.filter.searchPlaceholder")}
						value={search}
					/>
				</div>
				<div className="flex flex-col gap-1">
					<span className="font-medium text-sm">{t("admin.orders.filter.date")}</span>
					<DashboardDateRangePicker
						onChange={setDateRange}
						placeholder={t("admin.orders.filter.datePlaceholder")}
						value={dateRange}
					/>
				</div>
				{role !== "courier" && (
					<div className="min-w-48 flex-[1_1_12rem] space-y-1">
						<span className="font-medium text-sm">{t("admin.orders.origin.filter.label")}</span>
						<CustomSelect
							ariaLabel={t("admin.orders.origin.filter.label")}
							onChange={value => setOrigin(value as typeof origin)}
							options={[
								{ label: t("admin.orders.origin.filter.all"), value: "" },
								{ label: t("admin.orders.origin.filter.bio"), value: "bio" },
								{ label: t("admin.orders.origin.filter.instagram"), value: "instagram" },
							]}
							value={origin}
						/>
					</div>
				)}
				<AutoPrintControls />
			</div>

			{canViewAllUnits && !ordersQuery.isPending && <OriginMetrics orders={ordersQuery.data ?? []} />}

			{unitsQuery.isPending || ordersQuery.isPending ? (
				<div className="grid min-h-0 flex-1 gap-4 overflow-hidden sm:grid-cols-3">
					{availableStatuses.slice(0, 3).map(status => (
						<div className="space-y-4 rounded-brand border p-4" key={status}>
							<Skeleton className="h-6 w-32" />
							<Skeleton className="h-48 w-full" />
						</div>
					))}
				</div>
			) : unitsQuery.isError ? (
				<ErrorState title={t("admin.units.loadError")} />
			) : !canViewAllUnits && unitsQuery.data.length === 0 ? (
				<ErrorState
					description={t("admin.orders.noAssignedUnits.description")}
					title={t("admin.orders.noAssignedUnits.title")}
				/>
			) : (
				<>
					{ordersQuery.isError && <ErrorState className="shrink-0" title={t("admin.orders.loadError")} />}
					{/* An update that fails keeps the orders already on the board: the store still has to prepare them. */}
					{ordersQuery.data && (
						<OrdersKanban orders={ordersQuery.data} role={role} statuses={availableStatuses} />
					)}
				</>
			)}
		</Container>
	);
}
export const Route = createFileRoute("/admin/orders/")({ component: OrdersPage });
