import type { GetFinanceWallet200 } from "@/lib/api";

export const formatCents = (value: number) => (value / 100).toLocaleString("pt-BR", { currency: "BRL", style: "currency" });

export const formatDocument = (value: string) => value.length === 14
	? value.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5")
	: value.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");

export function feeLabel(summary: GetFinanceWallet200): string {
	const fixed = Number(summary.feePolicy.fixedCents);
	const percent = Number(summary.feePolicy.percentBasisPoints) / 100;
	return [fixed > 0 ? formatCents(fixed) : "", percent > 0 ? `${percent.toLocaleString("pt-BR")}%` : ""]
		.filter(Boolean)
		.join(" + ") || "Sem taxa";
}
