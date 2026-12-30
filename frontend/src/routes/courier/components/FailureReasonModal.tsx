import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Modal } from "@/components/ui/Modal";

interface FailureReasonModalProps {
	isOpen: boolean;
	isSaving: boolean;
	onClose: () => void;
	onSubmit: (reason: string) => void;
}

export function FailureReasonModal({ isOpen, isSaving, onClose, onSubmit }: FailureReasonModalProps) {
	const { t } = useTranslation();
	const [reason, setReason] = useState("");
	const trimmed = reason.trim();

	useEffect(() => {
		if (isOpen) setReason("");
	}, [isOpen]);

	return (
		<Modal isOpen={isOpen} onClose={onClose} title={t("courier.failureReason.title")} urlKey="failure-reason">
			<div className="space-y-4">
				<p className="text-muted-foreground text-sm">{t("courier.failureReason.description")}</p>
				<Label>
					{t("courier.failureReason.label")}
					<Input
						autoFocus
						maxLength={500}
						onChange={event => setReason(event.currentTarget.value)}
						placeholder={t("courier.failureReason.placeholder")}
						value={reason}
					/>
				</Label>
				<div className="flex justify-end gap-2">
					<Button onClick={onClose} type="button" variant="outline">
						{t("courier.failureReason.cancel")}
					</Button>
					<Button disabled={!trimmed || isSaving} onClick={() => onSubmit(trimmed)} type="button">
						{t("courier.failureReason.confirm")}
					</Button>
				</div>
			</div>
		</Modal>
	);
}
