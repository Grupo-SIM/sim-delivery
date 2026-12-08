import { LuArrowUpRight } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import type { GetFinanceWallet200 } from "@/lib/api";
import { formatCents, formatDocument } from "./withdrawal-format";

interface UnitBalancesProps {
	documents: GetFinanceWallet200["documents"];
	onRequest?: (unitId: string) => void;
}

/** Per-unit withdrawals: each unit shows the balance of its own CNPJ and is withdrawn separately. */
export function UnitBalances({ documents, onRequest }: UnitBalancesProps) {
	const units = documents.filter(document => document.unitId != null);
	if (units.length === 0) return null;

	return (
		<div className="space-y-2">
			<h3 className="font-medium text-sm">Saldo por unidade</h3>
			<ul className="divide-y divide-border rounded-md border border-border">
				{units.map(unit => (
					<li className="flex flex-wrap items-center justify-between gap-3 p-3" key={unit.unitId}>
						<div className="min-w-0">
							<p className="truncate font-medium text-sm">{unit.label}</p>
							<p className="text-muted-foreground text-xs">{formatDocument(unit.cnpj)}</p>
						</div>
						<div className="flex items-center gap-3">
							<strong className="text-sm">{formatCents(Number(unit.availableBalanceCents))}</strong>
							{onRequest && (
								<Button disabled={!unit.canRequest || Number(unit.availableBalanceCents) <= 0} onClick={() => onRequest(String(unit.unitId))} size="sm" type="button" variant="outline">
									<LuArrowUpRight /> Sacar
								</Button>
							)}
						</div>
					</li>
				))}
			</ul>
		</div>
	);
}
