import { createFileRoute } from "@tanstack/react-router";
import { useAdminUnitScope } from "@/hooks/use-admin-unit-scope";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Container } from "@/components/ui/Container";
import { ErrorState } from "@/components/ui/ErrorState";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Skeleton } from "@/components/ui/Skeleton";
import { TextField } from "@/components/ui/TextField";
import { canManageCatalog, canToggleProductAvailability } from "@/lib/staff-guard";
import { useGetProducts, useGetUnitsByUnitIdProducts } from "@/lib/api";
import { useAuthStore } from "@/stores";
import { CreateProductForm, ProductsTable } from "./components";

function ProductsPage() {
	const { t } = useTranslation();
	const role = useAuthStore(state => state.role);
	const canManage = canManageCatalog(role);
	const canToggleAvailability = canToggleProductAvailability(role);
	const { isReady, unitId } = useAdminUnitScope();
	const { data: products, isError, isPending } = useGetProducts();
	const { data: unitProducts, isPending: unitProductsPending } = useGetUnitsByUnitIdProducts(unitId || undefined, {
		query: { enabled: Boolean(unitId) },
	});
	const unitProductsByProduct = useMemo(
		() => new Map((unitProducts ?? []).map(unitProduct => [unitProduct.productId, unitProduct])),
		[unitProducts],
	);
	const [search, setSearch] = useState("");

	const filteredProducts = useMemo(() => {
		if (!products) return products;
		const query = search.trim().toLowerCase();
		return products.filter(
			product =>
				(!unitId || product.unitAvailability.some(unit => unit.unitId === unitId)) &&
				(!query || product.title.toLowerCase().includes(query)),
		);
	}, [products, search, unitId]);

	return (
		<Container className="space-y-6 py-6 sm:py-8">
			<SectionHeading subtitle={t("admin.products.catalogSubtitle")} title={t("admin.products.title")} />

			{canManage && <CreateProductForm />}

			<div className="max-w-sm">
				<TextField
					label={t("admin.products.search.label")}
					onValueChange={setSearch}
					placeholder={t("admin.products.search.placeholder")}
					value={search}
				/>
			</div>

			{isPending || !isReady || (Boolean(unitId) && unitProductsPending) ? (
				<Skeleton className="h-40 w-full" />
			) : isError ? (
				<ErrorState title={t("admin.products.loadError")} />
			) : (
				<ProductsTable
					canManage={canManage}
					canToggleAvailability={canToggleAvailability}
					products={filteredProducts ?? []}
					selectedUnitId={unitId || null}
					unitProducts={unitProductsByProduct}
				/>
			)}
		</Container>
	);
}

export const Route = createFileRoute("/admin/products/")({
	component: ProductsPage,
});
