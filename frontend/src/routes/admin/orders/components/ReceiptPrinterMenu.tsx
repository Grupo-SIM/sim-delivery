import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { LuExternalLink, LuPrinter } from "react-icons/lu";
import type { NativePrinter } from "@/lib/native-printer";

interface ReceiptPrinterMenuProps {
	onClose: () => void;
	onPrint: (printer: string | null) => void;
	printers: NativePrinter[];
	trigger: HTMLElement | null;
}

const ITEM_CLASS =
	"flex w-full cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-muted";

/** Portal popover listing the desktop printers; `null` means "open in the system viewer". */
export function ReceiptPrinterMenu({ onClose, onPrint, printers, trigger }: ReceiptPrinterMenuProps) {
	const { t } = useTranslation();
	const menuRef = useRef<HTMLDivElement | null>(null);
	const [pos, setPos] = useState({ left: 0, top: 0 });

	useLayoutEffect(() => {
		if (!trigger) return;
		const rect = trigger.getBoundingClientRect();
		const width = menuRef.current?.offsetWidth ?? 0;
		const height = menuRef.current?.offsetHeight ?? 0;
		const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
		const flip = rect.bottom + 4 + height > window.innerHeight && rect.top - 4 - height > 0;
		setPos({ left, top: flip ? rect.top - 4 - height : rect.bottom + 4 });
	}, [trigger]);

	useEffect(() => {
		function handlePointer(event: MouseEvent) {
			const target = event.target as Node;
			if (menuRef.current?.contains(target) || trigger?.contains(target)) return;
			onClose();
		}
		function handleKey(event: KeyboardEvent) {
			if (event.key === "Escape") onClose();
		}
		document.addEventListener("mousedown", handlePointer);
		document.addEventListener("keydown", handleKey);
		return () => {
			document.removeEventListener("mousedown", handlePointer);
			document.removeEventListener("keydown", handleKey);
		};
	}, [onClose, trigger]);

	return createPortal(
		<div
			className="fixed z-[100] min-w-48 rounded-lg border border-border bg-background p-1 shadow-lg"
			ref={menuRef}
			role="menu"
			style={{ left: pos.left, top: pos.top }}
		>
			<p className="px-3 py-1 font-medium text-muted-foreground text-xs">{t("admin.orders.receipt.choosePrinter")}</p>
			{printers.map(item => (
				<button className={ITEM_CLASS} key={item.name} onClick={() => onPrint(item.name)} role="menuitem" type="button">
					<LuPrinter aria-hidden className="size-4 shrink-0" />
					<span className="truncate">{item.label}</span>
				</button>
			))}
			<button className={ITEM_CLASS} onClick={() => onPrint(null)} role="menuitem" type="button">
				<LuExternalLink aria-hidden className="size-4 shrink-0" />
				<span>{t("admin.orders.receipt.systemViewer")}</span>
			</button>
		</div>,
		document.body,
	);
}
