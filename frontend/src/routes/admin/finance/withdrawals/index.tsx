import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { LuArrowLeft } from "react-icons/lu";
import { useAdminUnitScope } from "@/hooks/use-admin-unit-scope";
import { buttonClassName } from "@/components/ui/button-styles";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { useGetFinanceWallet, useGetFinanceWithdrawals } from "@/lib/api";
import { canAccessWithdrawals, canRequestWithdrawals } from "@/lib/staff-guard";
import { useAuthStore } from "@/stores";
import { WithdrawalHistory, WithdrawalRequestModal, WithdrawalSummary } from "./components";

function WithdrawalsPage() {
	const role = useAuthStore(state => state.role);
	const canView = canAccessWithdrawals(role);
	const canRequest = canRequestWithdrawals(role);
	const [open, setOpen] = useState(false);
	const [unitId, setUnitId] = useState<string | null>(null);
	const [page, setPage] = useState(1);
	const { isReady, unitId: scopeUnitId } = useAdminUnitScope();
	const unitParams = { unitId: scopeUnitId || undefined };
	const wallet = useGetFinanceWallet(unitParams, { query: { enabled: canView && isReady } });
	const history = useGetFinanceWithdrawals(
		{ ...unitParams, page, pageSize: 10 },
		{ query: { enabled: canView && isReady } },
	);

	// A new unit filter starts its history from the first page.
	useEffect(() => {
		setPage(1);
	}, [scopeUnitId]);

	if (!canView) return null;

	return (
		<Container className="space-y-6 py-8">
			<div className="flex flex-wrap items-end justify-between gap-4">
				<SectionHeading subtitle="Saldo e histórico de saques." title="Saques" />
				<Link className={buttonClassName({ variant: "outline" })} to="/admin/finance">
					<LuArrowLeft aria-hidden className="size-4" /> Relatório financeiro
				</Link>
			</div>
			<WithdrawalSummary isError={wallet.isError} isPending={wallet.isPending} onRequest={canRequest ? unitId => { setUnitId(unitId ?? null); setOpen(true); } : undefined} summary={wallet.data} />
			{canRequest && wallet.data && <WithdrawalRequestModal initialUnitId={unitId} isOpen={open} onClose={() => setOpen(false)} summary={wallet.data} />}
			<WithdrawalHistory data={history.data} isError={history.isError} isPending={history.isPending} onPageChange={setPage} />
		</Container>
	);
}

export const Route = createFileRoute("/admin/finance/withdrawals/")({ component: WithdrawalsPage });
