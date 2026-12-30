import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { NumericFormat } from "react-number-format";
import { Button } from "@/components/ui/button";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { Input } from "@/components/ui/input";
import { Label, RequiredMark } from "@/components/ui/label";
import { Modal } from "@/components/ui/Modal";
import { ModalFooter } from "@/components/ui/ModalFooter";
import { closeActiveModalHistory } from "@/hooks/use-modal-history";
import {
	type GetFinanceWallet200,
	getFinanceWalletQueryKey,
	getFinanceWithdrawalsQueryKey,
	usePostFinanceWithdrawals,
	usePostFinanceWithdrawalsQuote,
} from "@/lib/api";
import { showAlert, showToast } from "@/stores";
import { feeLabel, formatCents, formatDocument } from "./withdrawal-format";

interface WithdrawalRequestModalProps {
	/** Unit preselected when the modal opens from its own row. */
	initialUnitId?: string | null;
	isOpen: boolean;
	onClose: () => void;
	summary: GetFinanceWallet200;
}

function getQuoteErrorMessage(error: unknown) {
	const code =
		typeof error === "object" && error !== null && "data" in error
			? (error as { data?: { error?: string } }).data?.error
			: undefined;
	if (code === "WITHDRAWAL_AMOUNT_BELOW_MINIMUM") return "Valor abaixo do mínimo para saque.";
	if (code === "WITHDRAWAL_INVALID_AMOUNT") return "Informe um valor de saque válido.";
	if (code === "WITHDRAWAL_MERCHANT_NOT_CONFIGURED")
		return "Configure o CPF/CNPJ e a carteira da empresa antes de solicitar saques.";
	if (code === "WITHDRAWAL_PROVIDER_ERROR")
		return "A SimIntPay não respondeu. Aguarde alguns minutos e tente novamente.";
	return "Não foi possível calcular a cotação. Revise o valor e tente novamente.";
}

export function WithdrawalRequestModal({
	initialUnitId = null,
	isOpen,
	onClose,
	summary,
}: WithdrawalRequestModalProps) {
	const queryClient = useQueryClient();
	const [amountCents, setAmountCents] = useState(0);
	const documents = summary.documents;
	// With per-unit withdrawals every target is a unit with its own CNPJ and balance; start on one that can withdraw.
	const perUnit = documents.some(document => document.unitId != null);
	const requested = initialUnitId ? documents.findIndex(document => document.unitId === initialUnitId) : -1;
	const defaultIndex =
		requested >= 0
			? requested
			: Math.max(
					0,
					documents.findIndex(document => document.canRequest && Number(document.availableBalanceCents) > 0),
				);
	const [documentIndex, setDocumentIndex] = useState(defaultIndex);
	// Each document (company or unit CNPJ) has its own balance; the Pix key is always that CNPJ.
	const selectedDocument = documents[documentIndex] ?? null;
	const quote = usePostFinanceWithdrawalsQuote();
	const request = usePostFinanceWithdrawals();

	useEffect(() => {
		if (!isOpen) return;
		setDocumentIndex(defaultIndex);
		setAmountCents(0);
		quote.reset();
	}, [isOpen, quote.reset, defaultIndex]);

	useEffect(() => {
		if (!isOpen || amountCents <= 0) {
			quote.reset();
			return;
		}
		const timer = window.setTimeout(() => quote.mutate({ data: { grossAmountCents: amountCents } }), 250);
		return () => window.clearTimeout(timer);
	}, [amountCents, isOpen, quote.reset, quote.mutate]);

	const availableCents = Number(selectedDocument?.availableBalanceCents ?? 0);
	const belowMinimum = summary.minimumCents != null && amountCents < Number(summary.minimumCents);
	const quoteReady = Number(quote.data?.grossAmountCents) === amountCents;
	const valid =
		Boolean(selectedDocument?.canRequest) &&
		amountCents > 0 &&
		amountCents <= availableCents &&
		!belowMinimum &&
		quoteReady;

	return (
		<Modal isOpen={isOpen} onClose={onClose} title="Solicitar saque" urlKey="withdrawal-request">
			<div className="space-y-5">
				{perUnit && (
					<div className="space-y-2">
						<span className="font-medium text-sm">
							Unidade <RequiredMark />
						</span>
						<CustomSelect
							ariaLabel="Unidade do saque"
							onChange={value => {
								setDocumentIndex(Number(value));
								setAmountCents(0);
							}}
							options={documents.map((document, index) => ({
								label: `${document.label} — ${formatDocument(document.cnpj)} · ${formatCents(Number(document.availableBalanceCents))}`,
								value: String(index),
							}))}
							value={String(documentIndex)}
						/>
					</div>
				)}
				<Label>
					<span>
						Valor do saque <RequiredMark />
					</span>
					<NumericFormat
						customInput={Input}
						decimalScale={2}
						decimalSeparator=","
						inputMode="decimal"
						name="withdrawal-amount"
						onValueChange={({ floatValue }) => setAmountCents(Math.round((floatValue ?? 0) * 100))}
						placeholder="Ex: R$ 500,00"
						prefix="R$ "
						thousandSeparator="."
						value={amountCents > 0 ? amountCents / 100 : ""}
					/>
				</Label>
				<Label>
					<span>{perUnit ? "Chave Pix (CNPJ da unidade)" : "Chave Pix (CNPJ da empresa)"}</span>
					<Input
						autoComplete="off"
						disabled
						name="withdrawal-pix-key"
						placeholder="Ex: 00.000.000/0001-00"
						readOnly
						value={selectedDocument ? formatDocument(selectedDocument.cnpj) : ""}
					/>
				</Label>
				<div className="grid gap-2 rounded-md border border-border bg-muted/30 p-4 text-sm sm:grid-cols-3">
					<div>
						<p className="text-muted-foreground">Disponível</p>
						<strong>{formatCents(availableCents)}</strong>
					</div>
					<div>
						<p className="text-muted-foreground">Taxa</p>
						<strong>{feeLabel(summary)}</strong>
					</div>
					<div>
						<p className="text-muted-foreground">Líquido</p>
						<strong>{quote.data ? formatCents(Number(quote.data.netAmountCents)) : "—"}</strong>
					</div>
				</div>
				{amountCents > availableCents && (
					<p className="text-destructive text-sm">Valor acima do saldo disponível.</p>
				)}
				{selectedDocument && !selectedDocument.canRequest && (
					<p className="text-sm text-warning">
						Já existe um saque em andamento para {perUnit ? "esta unidade" : "este CNPJ"}.
					</p>
				)}
				{belowMinimum && (
					<p className="text-destructive text-sm">Mínimo: {formatCents(Number(summary.minimumCents))}.</p>
				)}
				{quote.isError && <p className="text-destructive text-sm">{getQuoteErrorMessage(quote.error)}</p>}
				<ModalFooter className="gap-2">
					<Button onClick={() => closeActiveModalHistory()} type="button" variant="outline">
						Descartar
					</Button>
					<Button
						disabled={!valid || request.isPending || quote.isPending}
						onClick={() =>
							request.mutate(
								{ data: { grossAmountCents: amountCents, unitId: selectedDocument?.unitId ?? null } },
								{
									onError: () => void showAlert("Não foi possível solicitar o saque."),
									onSuccess: async () => {
										await Promise.all([
											queryClient.invalidateQueries({ queryKey: getFinanceWalletQueryKey() }),
											queryClient.invalidateQueries({ queryKey: getFinanceWithdrawalsQueryKey() }),
										]);
										showToast("Saque solicitado com sucesso.", "positive");
										closeActiveModalHistory();
									},
								},
							)
						}
						type="button"
					>
						{request.isPending ? "Solicitando..." : "Confirmar saque"}
					</Button>
				</ModalFooter>
			</div>
		</Modal>
	);
}
