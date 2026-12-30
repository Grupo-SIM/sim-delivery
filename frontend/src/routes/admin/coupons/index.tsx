import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Container } from "@/components/ui/Container";
import { ErrorState } from "@/components/ui/ErrorState";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Skeleton } from "@/components/ui/Skeleton";
import { TextField } from "@/components/ui/TextField";
import { useAdminUnitScope } from "@/hooks/use-admin-unit-scope";
import { useGetCategories, useGetCoupons, useGetProducts, useGetUnits } from "@/lib/api";
import { CouponsTable, CreateCouponForm } from "./components";

function CouponsPage() {
	const { t } = useTranslation();
	const { isReady, unitId } = useAdminUnitScope();
	const couponsQuery = useGetCoupons({ unitId: unitId || undefined }, { query: { enabled: isReady } });
	const unitsQuery = useGetUnits();
	const categoriesQuery = useGetCategories();
	const productsQuery = useGetProducts();
	const [search, setSearch] = useState("");

	const filteredCoupons = useMemo(() => {
		if (!couponsQuery.data) return couponsQuery.data;
		const query = search.trim().toLowerCase();
		if (!query) return couponsQuery.data;
		return couponsQuery.data.filter(coupon => coupon.code.toLowerCase().includes(query));
	}, [couponsQuery.data, search]);

	return (
		<Container className="space-y-6 py-8">
			<SectionHeading subtitle={t("admin.coupons.subtitle")} title={t("admin.coupons.title")} />
			<CreateCouponForm categories={categoriesQuery.data} products={productsQuery.data} />
			<div className="max-w-sm">
				<TextField
					label={t("admin.coupons.search.label")}
					onValueChange={setSearch}
					placeholder={t("admin.coupons.search.placeholder")}
					value={search}
				/>
			</div>
			{!isReady ||
			couponsQuery.isPending ||
			unitsQuery.isPending ||
			categoriesQuery.isPending ||
			productsQuery.isPending ? (
				<Skeleton className="h-40 w-full" />
			) : couponsQuery.isError || unitsQuery.isError || categoriesQuery.isError || productsQuery.isError ? (
				<ErrorState title={t("admin.coupons.loadError")} />
			) : (
				<CouponsTable
					categories={categoriesQuery.data}
					coupons={filteredCoupons ?? []}
					products={productsQuery.data}
					units={unitsQuery.data}
				/>
			)}
		</Container>
	);
}

export const Route = createFileRoute("/admin/coupons/")({
	component: CouponsPage,
});
