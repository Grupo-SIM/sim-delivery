import { type ComponentPropsWithoutRef, type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { LuCheck } from "react-icons/lu";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/Tooltip";

interface ConfirmActionButtonProps
	extends Omit<ComponentPropsWithoutRef<typeof Button>, "children" | "onClick"> {
	children: ReactNode;
	confirming?: boolean;
	confirmation: string;
	confirmLabel: string;
	confirmIcon?: ReactNode;
	idleIcon?: ReactNode;
	onConfirm: () => void;
	onConfirmingChange?: (confirming: boolean) => void;
	tooltip?: string;
}

/** Two-click destructive action with an anchored confirmation tooltip. */
export function ConfirmActionButton({
	children,
	confirming: controlledConfirming,
	confirmation,
	confirmLabel,
	confirmIcon,
	idleIcon,
	onConfirm,
	onConfirmingChange,
	tooltip,
	...buttonProps
}: ConfirmActionButtonProps) {
	const [uncontrolledConfirming, setUncontrolledConfirming] = useState(false);
	const { t } = useTranslation();
	const confirming = controlledConfirming ?? uncontrolledConfirming;
	// Same text as the idle label would look like nothing happened: switch to a generic prompt.
	const visibleConfirmLabel = children === confirmLabel ? t("actions.confirm") : confirmLabel;

	function setConfirming(next: boolean) {
		if (controlledConfirming === undefined) setUncontrolledConfirming(next);
		onConfirmingChange?.(next);
	}

	useEffect(() => {
		if (!confirming) return;

		const timeout = window.setTimeout(() => {
			if (controlledConfirming === undefined) setUncontrolledConfirming(false);
			onConfirmingChange?.(false);
		}, 3_000);
		return () => window.clearTimeout(timeout);
	}, [confirming, controlledConfirming, onConfirmingChange]);

	function handleClick() {
		if (!confirming) {
			setConfirming(true);
			return;
		}

		setConfirming(false);
		onConfirm();
	}

	return (
		<Tooltip
			content={confirming ? confirmation : (tooltip ?? buttonProps["aria-label"] ?? "")}
			open={confirming || undefined}
		>
			<Button
				{...buttonProps}
				aria-label={confirming ? confirmLabel : buttonProps["aria-label"]}
				onClick={handleClick}
			>
				{confirming ? (confirmIcon ?? <LuCheck className="size-4" />) : idleIcon}
				{confirming ? (buttonProps.size === "icon" ? null : visibleConfirmLabel) : children}
			</Button>
		</Tooltip>
	);
}
