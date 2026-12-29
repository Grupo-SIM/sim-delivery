import type { GetFinanceWallet200, GetFinanceWithdrawals200 } from "@/lib/api/generated/api";
import { createdAt } from "../../company";
import { defineDomain, findOr404, newId, refuse, reply, type Wire } from "../domain";

export type Wallet = Wire<GetFinanceWallet200>;
export type Withdrawal = Wire<GetFinanceWithdrawals200["items"][number]>;

export const makeWithdrawal = (changes: Partial<Withdrawal> = {}): Withdrawal => ({
	cnpj: "11222333000181",
	createdAt,
	externalWithdrawalId: "external",
	feeCents: 200,
	grossAmountCents: 10_000,
	id: "withdrawal",
	netAmountCents: 9800,
	pixKey: "11222333000181",
	receiptAvailable: true,
	rejectionReason: null,
	status: "COMPLETED",
	unitId: null,
	unitName: null,
	updatedAt: createdAt,
	...changes,
});

/** One company document with R$ 500,00, a fee of R$ 2,00 and a minimum of R$ 10,00. */
export const makeWallet = (changes: Partial<Wallet> = {}): Wallet => ({
	availableBalanceCents: 50_000,
	blockReason: null,
	canRequest: true,
	configured: true,
	documents: [
		{
			availableBalanceCents: 50_000,
			canRequest: true,
			cnpj: "11222333000181",
			label: "Padaria Aurora",
			unitId: null,
		},
	],
	feePolicy: { fixedCents: 200, percentBasisPoints: 0 },
	minimumCents: 1000,
	pixKey: "11222333000181",
	processingCount: 0,
	processingGrossCents: 0,
	...changes,
});

const finance = defineDomain("finance", () => ({ wallet: makeWallet(), withdrawals: [makeWithdrawal()] }), {
	"GET /finance/wallet": (_, state) => state.wallet,
	"GET /finance/withdrawals": ({ query }, state) => {
		const page = Number(query.get("page") ?? 1);
		const pageSize = Number(query.get("pageSize") ?? 10);
		return {
			items: state.withdrawals.slice((page - 1) * pageSize, page * pageSize),
			meta: {
				page,
				pageSize,
				totalItems: state.withdrawals.length,
				totalPages: Math.max(1, Math.ceil(state.withdrawals.length / pageSize)),
			},
		};
	},
	"GET /finance/withdrawals/{withdrawalId}/receipt": ({ params }, state) => {
		findOr404(state.withdrawals, params.withdrawalId!, "WITHDRAWAL_NOT_FOUND");
		return reply(200, "%PDF-1.4", "application/pdf");
	},
	"POST /finance/withdrawals": ({ body }, state) => {
		const document = state.wallet.documents.find(each => each.unitId === (body.unitId ?? null));
		if (!document?.canRequest || body.grossAmountCents > Number(document.availableBalanceCents))
			return refuse(409, "WITHDRAWAL_UNAVAILABLE");
		const withdrawal = makeWithdrawal({
			cnpj: document.cnpj,
			grossAmountCents: body.grossAmountCents,
			id: newId("withdrawal"),
			netAmountCents: body.grossAmountCents - Number(state.wallet.feePolicy.fixedCents),
			pixKey: document.cnpj,
			receiptAvailable: false,
			status: "PENDING",
			unitId: document.unitId,
			unitName: document.unitId && document.label,
		});
		state.withdrawals.unshift(withdrawal);
		document.availableBalanceCents = Number(document.availableBalanceCents) - body.grossAmountCents;
		document.canRequest = false;
		state.wallet.availableBalanceCents = Number(state.wallet.availableBalanceCents) - body.grossAmountCents;
		state.wallet.canRequest = state.wallet.documents.some(each => each.canRequest);
		state.wallet.processingCount = Number(state.wallet.processingCount) + 1;
		state.wallet.processingGrossCents = Number(state.wallet.processingGrossCents) + body.grossAmountCents;
		return withdrawal;
	},
	"POST /finance/withdrawals/quote": ({ body }, { wallet }) => ({
		feeCents: wallet.feePolicy.fixedCents,
		grossAmountCents: body.grossAmountCents,
		netAmountCents: body.grossAmountCents - Number(wallet.feePolicy.fixedCents),
	}),
});
export default finance;
