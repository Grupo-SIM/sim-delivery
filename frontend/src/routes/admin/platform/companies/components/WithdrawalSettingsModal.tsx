import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { NumericFormat } from "react-number-format";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/Checkbox";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { Input } from "@/components/ui/input";
import { Label, RequiredMark } from "@/components/ui/label";
import { Modal } from "@/components/ui/Modal";
import { ModalFooter } from "@/components/ui/ModalFooter";
import { TextField } from "@/components/ui/TextField";
import { closeActiveModalHistory } from "@/hooks/use-modal-history";
import { getCompaniesQueryKey, type GetCompanies200, usePatchCompaniesByCompanyIdWithdrawalSettings } from "@/lib/api";
import { MerchantDocumentField } from "@/components/ui/MerchantDocumentField";
import { isValidMerchantDocument } from "@/lib/merchant-document";
import { showAlert, showToast } from "@/stores";

const toCnpjSource = (source: string): "COMPANY" | "UNIT" => (source === "COMPANY" ? "COMPANY" : "UNIT");

interface WithdrawalSettingsModalProps { company: GetCompanies200[number]; isOpen: boolean; onClose: () => void; }

export function WithdrawalSettingsModal({ company, isOpen, onClose }: WithdrawalSettingsModalProps) {
	const queryClient = useQueryClient();
	const [cnpj, setCnpj] = useState(company.cnpj ?? "");
	const [cnpjSource, setCnpjSource] = useState<"COMPANY" | "UNIT">(toCnpjSource(company.cnpjSource));
	const [hasMinimum, setHasMinimum] = useState(company.withdrawalMinimumCents != null);
	const [minimumCents, setMinimumCents] = useState(Number(company.withdrawalMinimumCents ?? 0));
	const [pixKey, setPixKey] = useState(company.withdrawalPixKey ?? "");
	// Each unit carries its own document when the source is UNIT, so the company one is then optional.
	const documentRequired = cnpjSource === "COMPANY";
	const documentValid = cnpj ? isValidMerchantDocument(cnpj) : !documentRequired;
	const update = usePatchCompaniesByCompanyIdWithdrawalSettings();

	useEffect(() => {
		if (!isOpen) return;
		setCnpj(company.cnpj ?? "");
		setCnpjSource(toCnpjSource(company.cnpjSource));
		setHasMinimum(company.withdrawalMinimumCents != null);
		setMinimumCents(Number(company.withdrawalMinimumCents ?? 0));
		setPixKey(company.withdrawalPixKey ?? "");
	}, [company, isOpen]);

	return <Modal isOpen={isOpen} onClose={onClose} title={`Configuração financeira — ${company.name}`} urlKey="company-withdrawal-settings" urlState={company.id}>
		<div className="space-y-5">
			<div className="space-y-2">
				<span className="font-medium text-sm">Documento de pedidos e saques</span>
				<CustomSelect ariaLabel="Documento de pedidos e saques" onChange={next => setCnpjSource(next as "COMPANY" | "UNIT")} options={[{ label: "Unidade — cada unidade usa o próprio CPF/CNPJ e tem seu saldo", value: "UNIT" }, { label: "Empresa — um único CPF/CNPJ e saldo para toda a empresa", value: "COMPANY" }]} value={cnpjSource} />
			</div>
			<MerchantDocumentField onChange={setCnpj} required={documentRequired} value={cnpj} />
			<TextField autoComplete="off" label="Chave Pix padrão" name="company-withdrawal-pix-key" onValueChange={setPixKey} placeholder="Ex: financeiro@empresa.com.br" value={pixKey} />
			<label className="flex cursor-pointer items-center gap-2 text-sm"><Checkbox checked={hasMinimum} onChange={event => setHasMinimum(event.currentTarget.checked)} />Aplicar valor mínimo local</label>
			{hasMinimum && <Label><span>Valor mínimo <RequiredMark /></span><NumericFormat customInput={Input} decimalScale={2} decimalSeparator="," inputMode="decimal" name="company-withdrawal-minimum" onValueChange={({ floatValue }) => setMinimumCents(Math.round((floatValue ?? 0) * 100))} placeholder="Ex: R$ 100,00" prefix="R$ " thousandSeparator="." value={minimumCents / 100} /></Label>}
			<ModalFooter className="gap-2"><Button onClick={() => closeActiveModalHistory()} type="button" variant="outline">Descartar</Button><Button disabled={update.isPending || !documentValid || (hasMinimum && minimumCents <= 0)} onClick={() => update.mutate({ companyId: company.id, data: { cnpj: cnpj || null, cnpjSource, minimumCents: hasMinimum ? minimumCents : null, pixKey } }, { onError: () => void showAlert("Não foi possível salvar a configuração financeira."), onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: getCompaniesQueryKey() }); showToast("Configuração financeira salva.", "positive"); closeActiveModalHistory(); } })} type="button">{update.isPending ? "Salvando..." : "Salvar"}</Button></ModalFooter>
		</div>
	</Modal>;
}
