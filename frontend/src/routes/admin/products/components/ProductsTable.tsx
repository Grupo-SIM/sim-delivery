import { useTranslation } from "react-i18next";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import type { GetProducts200, GetUnitsByUnitIdProducts200 } from "@/lib/api";
import { ProductRow } from "./ProductRow";
import { useCompanyLoyaltyEnabled } from "@/hooks/use-company-loyalty";

interface ProductsTableProps {
	canManage: boolean;
	canToggleAvailability: boolean;
	products: GetProducts200;
	selectedUnitId: string | null;
	unitProducts: Map<string, GetUnitsByUnitIdProducts200[number]>;
}

export function ProductsTable({ canManage, canToggleAvailability, products, selectedUnitId, unitProducts }: ProductsTableProps) {
	const { t } = useTranslation();
	const loyaltyEnabled = useCompanyLoyaltyEnabled();

	if (products.length === 0) {
		return <EmptyState title={t("admin.products.empty")} />;
	}

	return (
		<DataTable>
			<thead>
				<tr className="border-border border-b text-left text-muted-foreground">
					<th className="min-w-56 px-4 py-3 font-medium">{t("admin.products.columns.product")}</th>
					<th className="whitespace-nowrap px-4 py-3 font-medium">{t("admin.products.columns.price")}</th>
					{loyaltyEnabled && (
						<th className="whitespace-nowrap px-4 py-3 font-medium">
							{t("admin.products.columns.cashback")}
						</th>
					)}
					<th className="whitespace-nowrap px-4 py-3 text-center font-medium">
						{t("admin.products.columns.customizations")}
					</th>
					<th className="whitespace-nowrap px-4 py-3 font-medium">
						{t("admin.products.columns.categories")}
					</th>
					<th className="whitespace-nowrap px-4 py-3 font-medium">{t("admin.products.columns.tags")}</th>
					{(canManage || canToggleAvailability) && <th className="px-4 py-3" />}
				</tr>
			</thead>
			<tbody>
				{products.map(product => (
					<ProductRow
						canManage={canManage}
					canToggleAvailability={canToggleAvailability}
					key={product.id}
					product={product}
					selectedUnitId={selectedUnitId}
					unitProduct={unitProducts.get(product.id)}
				/>
				))}
			</tbody>
		</DataTable>
	);
}
