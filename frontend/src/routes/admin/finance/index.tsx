import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { LuInfo } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { buttonClassName } from "@/components/ui/button-styles";
import { Container } from "@/components/ui/Container";
import { ErrorState } from "@/components/ui/ErrorState";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatCard } from "@/components/ui/StatCard";
import { useAdminUnitScope } from "@/hooks/use-admin-unit-scope";
import { useCompanyLoyaltyEnabled } from "@/hooks/use-company-loyalty";
import {
	exportReports,
	type GetReportsFinancialQueryParamsGroupByEnumKey,
	useGetReportsBusiness,
	useGetReportsFinancial,
	useGetReportsProductProfitability,
} from "@/lib/api";
import { canAccessWithdrawals } from "@/lib/staff-guard";
import { DashboardDateRangePicker, type DashboardPeriodSelection } from "@/routes/admin/components";
import { showToast, useAuthStore } from "@/stores";
import {
	CancellationByStage,
	CancellationSummary,
	CustomerMetrics,
	DiscountMetrics,
	FinancialDistribution,
	FinancialTrend,
	OperationsMetrics,
	PaymentAbandonmentSummary,
	ProductRevenue,
	StaffReport,
	UnitComparisonTable,
} from "./components";

type FinancePeriod = DashboardPeriodSelection | "sinceLastWithdrawal";

const formatCents = (cents: number) =>
	(cents / 100).toLocaleString("pt-BR", { currency: "BRL", style: "currency" });
function FinancePage() {
	const { t } = useTranslation();
	const loyaltyEnabled = useCompanyLoyaltyEnabled();
	const role = useAuthStore(state => state.role);
	const canViewWithdrawals = canAccessWithdrawals(role);
	const [period, setPeriod] = useState<FinancePeriod>("sinceLastWithdrawal");
	const [isExporting, setIsExporting] = useState(false);
	const [dateRange, setDateRange] = useState<{ endDate: string; startDate: string } | null>(null);
	const { unitId } = useAdminUnitScope();
	const queryPeriod = period === "custom" ? undefined : period;
	// Open-ended range: the backend picks the grain from the age of the last withdrawal.
	const groupBy: GetReportsFinancialQueryParamsGroupByEnumKey | undefined =
		queryPeriod === "sinceLastWithdrawal"
			? undefined
			: queryPeriod === "today" || queryPeriod === "yesterday"
				? "hourOfDay"
				: queryPeriod === "week"
					? "dayOfWeek"
					: queryPeriod === "month" || queryPeriod === "lastMonth" || !queryPeriod
						? "dayOfMonth"
						: queryPeriod === "quarter" || queryPeriod === "semester"
							? "month"
							: "quarter";
	const {
		data: report,
		isError,
		isPending,
	} = useGetReportsFinancial({
		...dateRange,
		...(groupBy ? { groupBy } : {}),
		...(unitId ? { unitId } : {}),
		period: queryPeriod,
	});
	const {
		data: business,
		isError: businessError,
		isPending: businessPending,
	} = useGetReportsBusiness({
		...dateRange,
		...(unitId ? { unitId } : {}),
		period: queryPeriod,
	});
	const products = useGetReportsProductProfitability({
		...dateRange,
		...(unitId ? { unitId } : {}),
		period: queryPeriod,
	});
	const productRevenue =
		products.data
			?.filter(product => Number(product.totalRevenue) > 0)
			.map(product => ({
				productId: product.productId,
				productName: product.productName,
				totalQuantity: Number(product.totalQuantity),
				totalRevenue: Number(product.totalRevenue),
			})) ?? [];
	const labels: Record<FinancePeriod, string> = {
		custom: t("admin.reports.period.custom"),
		lastMonth: t("admin.reports.period.lastMonth"),
		month: t("admin.reports.period.month"),
		quarter: t("admin.reports.period.quarter"),
		semester: t("admin.reports.period.semester"),
		sinceLastWithdrawal: t("admin.reports.period.sinceLastWithdrawal"),
		today: t("admin.reports.period.today"),
		week: t("admin.reports.period.week"),
		year: t("admin.reports.period.year"),
		yesterday: t("admin.reports.period.yesterday"),
	};
	const translatePaymentMethod = (method: string) =>
		t(`admin.reports.finance.paymentMethod.${method}`, { defaultValue: method });
	const translateDeliveryMethod = (method: string) =>
		t(`admin.reports.finance.deliveryMethod.${method}`, { defaultValue: method });

	async function handleExport() {
		setIsExporting(true);
		try {
			await exportReports({ ...dateRange, ...(unitId ? { unitId } : {}), period: queryPeriod });
			showToast(t("admin.reports.export.success"), "positive");
		} catch {
			showToast(t("admin.reports.export.error"), "negative");
		} finally {
			setIsExporting(false);
		}
	}

	if (isError || (!isPending && !report))
		return (
			<Container className="py-8">
				<ErrorState title={t("admin.reports.loadError")} />
			</Container>
		);

	const loadingValue = <Skeleton className="h-6 w-36" />;
	const loadingHint = <Skeleton className="h-[11px] w-32" />;
	const knownRevenue = Number(report?.summary.knownItemNetRevenueCents ?? 0);
	const totalItemRevenue = knownRevenue + Number(report?.summary.unknownCostRevenueCents ?? 0);
	const coverageHint = totalItemRevenue
		? `Sobre ${Math.round((knownRevenue / totalItemRevenue) * 100)}% da receita com custo cadastrado`
		: "Nenhum item com custo cadastrado";
	const withCoverage = (change: number | null | undefined) =>
		typeof change === "number"
			? `${change >= 0 ? "+" : ""}${change.toFixed(1)}% vs. período anterior · ${coverageHint}`
			: coverageHint;
	const cards = report
		? [
				{ change: null, label: "Faturamento", value: formatCents(Number(report.summary.grossRevenueCents)) },
				{
					change: report.comparison.netRevenuePercent,
					label: "Receita líquida",
					value: formatCents(Number(report.summary.netRevenueCents)),
				},
				{ change: null, label: "Frete", value: formatCents(Number(report.summary.deliveryFeeCents)) },
				{ change: null, label: "Coprodução", value: formatCents(Number(report.summary.coproductionCents)) },
				{
					change: report.comparison.orderCountPercent,
					label: "Pedidos",
					value: Number(report.summary.orderCount),
				},
				{
					change: report.comparison.averageOrderValuePercent,
					label: "Ticket médio",
					value: formatCents(Number(report.summary.averageOrderValue)),
				},
				{
					change: withCoverage(report.comparison.grossProfitPercent),
					label: "Lucro bruto",
					value: knownRevenue ? formatCents(Number(report.summary.grossProfitCents)) : "—",
				},
				{
					change: withCoverage(report.comparison.grossMarginPercent),
					label: "Margem bruta",
					value:
						report.summary.grossMarginPercent === null
							? "—"
							: `${Number(report.summary.grossMarginPercent).toFixed(1)}%`,
				},
			]
		: [
				{ change: null, label: "Faturamento", value: loadingValue },
				{ change: loadingHint, label: "Receita líquida", value: loadingValue },
				{ change: null, label: "Frete", value: loadingValue },
				{ change: null, label: "Coprodução", value: loadingValue },
				{ change: loadingHint, label: "Pedidos", value: loadingValue },
				{ change: loadingHint, label: "Ticket médio", value: loadingValue },
				{ change: loadingHint, label: "Lucro bruto", value: loadingValue },
				{ change: loadingHint, label: "Margem bruta", value: loadingValue },
			];
	const trend = report?.trend.map(row => ({ ...row, netRevenueCents: Number(row.netRevenueCents) })) ?? [];
	const payment =
		report?.distribution.payment.map(row => ({
			...row,
			netRevenueCents: Number(row.netRevenueCents),
			orderCount: Number(row.orderCount),
		})) ?? [];
	const delivery =
		report?.distribution.delivery.map(row => ({
			...row,
			netRevenueCents: Number(row.netRevenueCents),
			orderCount: Number(row.orderCount),
		})) ?? [];

	return (
		<Container className="space-y-6 py-8">
			<div className="flex flex-wrap items-end justify-between gap-4">
				<SectionHeading
					subtitle="Resultado consolidado por competência financeira."
					title="Relatório financeiro"
				/>
				<div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
					<DashboardDateRangePicker
						onChange={range => {
							setDateRange(range);
							setPeriod("custom");
						}}
						onPresetChange={nextPeriod => {
							setDateRange(null);
							setPeriod(nextPeriod as FinancePeriod);
						}}
						placeholder={t("admin.reports.period.customPlaceholder")}
						presetOptions={Object.entries(labels).map(([value, label]) => ({ label, value }))}
						presetValue={period}
						value={dateRange}
					/>
					{canViewWithdrawals && (
						<Link className={buttonClassName({ variant: "outline" })} to="/admin/finance/withdrawals">
							Saques
						</Link>
					)}
					<Link className={buttonClassName({ variant: "outline" })} to="/admin/finance/products">
						{t("admin.reports.finance.products.link")}
					</Link>
					<Button disabled={isExporting} onClick={() => void handleExport()} type="button" variant="outline">
						{isExporting ? t("admin.reports.export.pending") : t("admin.reports.export.button")}
					</Button>
				</div>
			</div>
			<p className="flex items-start gap-2 rounded-brand border border-border bg-card/50 px-3 py-2 text-muted-foreground text-sm">
				<LuInfo aria-hidden className="mt-0.5 size-4 shrink-0" />
				Apenas pedidos pagos entram nas estatísticas deste relatório, mesmo antes de concluídos.
			</p>
			<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
				{cards.map(card => (
					<StatCard
						hint={
							typeof card.change === "number"
								? `${card.change >= 0 ? "+" : ""}${card.change.toFixed(1)}% vs. período anterior`
								: card.change
						}
						key={card.label}
						label={card.label}
						value={card.value}
					/>
				))}
			</div>
			<FinancialTrend
				formatCents={formatCents}
				isPending={isPending}
				rows={trend}
				title="Tendência financeira"
			/>
			<div className="grid gap-6 lg:grid-cols-2">
				<FinancialDistribution
					empty="Sem dados no período."
					formatCents={formatCents}
					isPending={isPending}
					rows={payment}
					title="Receita por forma de pagamento"
					translateMethod={translatePaymentMethod}
					unreported="Não informado"
				/>
				<FinancialDistribution
					empty="Sem dados no período."
					formatCents={formatCents}
					isPending={isPending}
					rows={delivery}
					title="Receita por modalidade de entrega"
					translateMethod={translateDeliveryMethod}
					unreported="Não informado"
				/>
			</div>
			<ProductRevenue
				formatCents={formatCents}
				isError={products.isError}
				isPending={products.isPending}
				rows={productRevenue}
			/>
			<div className="grid gap-4 sm:grid-cols-2">
				<StatCard
					label={loyaltyEnabled ? "Descontos e cashback" : "Descontos"}
					value={
						report
							? formatCents(
									Number(report.summary.discountCents) +
										(loyaltyEnabled ? Number(report.summary.cashbackRedeemedCents) : 0),
								)
							: loadingValue
					}
				/>
				<StatCard
					hint={report ? "Lucro considera somente itens com custo conhecido." : loadingHint}
					label="Receita sem custo conhecido"
					value={report ? formatCents(Number(report.summary.unknownCostRevenueCents)) : loadingValue}
				/>
			</div>
			<CancellationSummary
				cancellation={
					report && {
						...report.cancellation,
						averageCanceledTicket: Number(report.cancellation.averageCanceledTicket),
						canceledOrderCount: Number(report.cancellation.canceledOrderCount),
						lostRevenueCents: Number(report.cancellation.lostRevenueCents),
						pendingRefundCents: Number(report.cancellation.pendingRefundCents),
						refundedCents: Number(report.cancellation.refundedCents),
						wastedCostCents: Number(report.cancellation.wastedCostCents),
					}
				}
				cancelRatePercentPoints={report?.comparison.cancelRatePercentPoints ?? null}
				formatCents={formatCents}
				isPending={isPending}
			/>
			<CancellationByStage
				formatCents={formatCents}
				isPending={isPending}
				rows={
					report?.cancellation.byStage.map(row => ({
						...row,
						lostRevenueCents: Number(row.lostRevenueCents),
						orderCount: Number(row.orderCount),
					})) ?? []
				}
			/>
			<PaymentAbandonmentSummary
				formatCents={formatCents}
				isPending={isPending}
				paymentAbandonment={
					report && {
						abandonedOrderCount: Number(report.paymentAbandonment.abandonedOrderCount),
						abandonedValueCents: Number(report.paymentAbandonment.abandonedValueCents),
						averageAbandonedTicket: Number(report.paymentAbandonment.averageAbandonedTicket),
					}
				}
			/>
			{businessError ? (
				<ErrorState title={t("admin.reports.loadError")} />
			) : (
				<>
					<CustomerMetrics
						customers={
							business && {
								...business.customers,
								newCustomers: Number(business.customers.newCustomers),
								returningCustomers: Number(business.customers.returningCustomers),
								revenuePerCustomer: Number(business.customers.revenuePerCustomer),
							}
						}
						formatCents={formatCents}
						isPending={businessPending}
					/>
					<DiscountMetrics
						discounts={
							business && {
								...business.discounts,
								cashbackRedeemedCents: Number(business.discounts.cashbackRedeemedCents),
								couponOrderCount: Number(business.discounts.couponOrderCount),
								discountCents: Number(business.discounts.discountCents),
								loyaltyPointsRedeemed: Number(business.discounts.loyaltyPointsRedeemed),
								topCoupons: business.discounts.topCoupons.map(coupon => ({
									...coupon,
									discountCents: Number(coupon.discountCents),
									orderCount: Number(coupon.orderCount),
									revenueCents: Number(coupon.revenueCents),
								})),
							}
						}
						formatCents={formatCents}
						isPending={businessPending}
					/>
					<OperationsMetrics
						isPending={businessPending}
						operations={
							business && {
								...business.operations,
								peaks: {
									byDayOfWeek: business.operations.peaks.byDayOfWeek.map(row => ({
										...row,
										orderCount: Number(row.orderCount),
									})),
									byHourOfDay: business.operations.peaks.byHourOfDay.map(row => ({
										...row,
										orderCount: Number(row.orderCount),
									})),
								},
							}
						}
					/>
					<StaffReport
						cooks={
							business?.cooks.map(row => ({
								...row,
								averageMinutes: row.averageMinutes === null ? null : Number(row.averageMinutes),
								canceledOrderCount: Number(row.canceledOrderCount),
								deliveryFeeCents: Number(row.deliveryFeeCents),
								fastestMinutes: row.fastestMinutes === null ? null : Number(row.fastestMinutes),
								orderCount: Number(row.orderCount),
								orders: row.orders.map(order => ({
									...order,
									deliveryFeeCents: Number(order.deliveryFeeCents),
									displayNumber: Number(order.displayNumber),
									minutes: order.minutes === null ? null : Number(order.minutes),
									totalCents: Number(order.totalCents),
								})),
								slowestMinutes: row.slowestMinutes === null ? null : Number(row.slowestMinutes),
								totalCents: Number(row.totalCents),
							})) ?? []
						}
						couriers={
							business?.couriers.map(row => ({
								...row,
								averageMinutes: row.averageMinutes === null ? null : Number(row.averageMinutes),
								canceledOrderCount: Number(row.canceledOrderCount),
								deliveryFeeCents: Number(row.deliveryFeeCents),
								fastestMinutes: row.fastestMinutes === null ? null : Number(row.fastestMinutes),
								orderCount: Number(row.orderCount),
								orders: row.orders.map(order => ({
									...order,
									deliveryFeeCents: Number(order.deliveryFeeCents),
									displayNumber: Number(order.displayNumber),
									minutes: order.minutes === null ? null : Number(order.minutes),
									totalCents: Number(order.totalCents),
								})),
								slowestMinutes: row.slowestMinutes === null ? null : Number(row.slowestMinutes),
								totalCents: Number(row.totalCents),
							})) ?? []
						}
						formatCents={formatCents}
						isPending={businessPending}
					/>
					<UnitComparisonTable
						formatCents={formatCents}
						isPending={businessPending}
						rows={
							business?.units.map(row => ({
								...row,
								averageOrderValue: Number(row.averageOrderValue),
								cancelRatePercent: Number(row.cancelRatePercent),
								grossMarginPercent: row.grossMarginPercent === null ? null : Number(row.grossMarginPercent),
								netRevenueCents: Number(row.netRevenueCents),
								orderCount: Number(row.orderCount),
							})) ?? []
						}
					/>
				</>
			)}
		</Container>
	);
}

export const Route = createFileRoute("/admin/finance/")({ component: FinancePage });
