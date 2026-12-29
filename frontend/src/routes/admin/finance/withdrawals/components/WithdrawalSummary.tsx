import { LuArrowUpRight } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatCard } from "@/components/ui/StatCard";
import type { GetFinanceWallet200 } from "@/lib/api";
import { UnitBalances } from "./UnitBalances";
import { feeLabel, formatCents } from "./withdrawal-format";

interface WithdrawalSummaryProps {
	isError: boolean;
	isPending: boolean;
	onRequest?: (unitId?: string) => void;
	summary?: GetFinanceWallet200;
}

export function WithdrawalSummary({ isError, isPending, onRequest, summary }: WithdrawalSummaryProps) {
	return (
		<section className="space-y-3 rounded-brand border border-border bg-card/50 p-4">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div>
					<h2 className="font-semibold text-lg">Saldo SIM INT PAY</h2>
					<p className="text-muted-foreground text-sm">Valores atualizados pela SIM INT PAY.</p>
				</div>
				{onRequest && (
					<Button
						disabled={!summary?.configured || !summary.canRequest || isPending}
						onClick={() => onRequest()}
						type="button"
					>
						<LuArrowUpRight /> Solicitar saque
					</Button>
				)}
			</div>
			<div className="grid gap-3 sm:grid-cols-3">
				<StatCard
					label="Saldo disponível"
					tone="success"
					value={
						isPending ? (
							<Skeleton className="h-7 w-32" />
						) : summary ? (
							formatCents(Number(summary.availableBalanceCents))
						) : (
							"—"
						)
					}
				/>
				<StatCard
					hint={
						isPending ? (
							<Skeleton className="h-3 w-36" />
						) : (
							summary &&
							`${Number(summary.processingCount)} ${Number(summary.processingCount) === 1 ? "saque" : "saques"} em processamento`
						)
					}
					label="Saldo em processamento"
					value={
						isPending ? (
							<Skeleton className="h-7 w-32" />
						) : summary ? (
							formatCents(Number(summary.processingGrossCents))
						) : (
							"—"
						)
					}
				/>
				<StatCard
					hint={
						isPending ? (
							<Skeleton className="h-3 w-36" />
						) : (
							summary &&
							`Valor mínimo: ${summary.minimumCents == null ? "sem mínimo" : formatCents(Number(summary.minimumCents))}`
						)
					}
					label="Taxa de saque"
					value={isPending ? <Skeleton className="h-7 w-32" /> : summary ? feeLabel(summary) : "—"}
				/>
			</div>
			{summary?.configured && <UnitBalances documents={summary.documents} onRequest={onRequest} />}
			{isError && (
				<p className="text-destructive text-sm">
					Não foi possível consultar a carteira. O relatório abaixo continua disponível.
				</p>
			)}
			{summary && !summary.configured && (
				<p className="text-destructive text-sm">CPF/CNPJ e carteira ainda não configurados.</p>
			)}
			{summary?.configured && !summary.canRequest && (
				<p className="text-sm text-warning">
					Saque indisponível no momento. Consulte o saldo e tente novamente mais tarde.
				</p>
			)}
		</section>
	);
}
