import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LuChevronDown, LuX } from "react-icons/lu";
import { cn } from "@/lib/utils";
import { Checkbox } from "./Checkbox";
import type { SelectOption } from "./CustomSelect";
import { computePosition, type DropdownPos } from "./dropdown-position";
import { PopupFocusScope } from "./PopupFocusScope";
import { ScrollArea } from "./ScrollArea";
import { Tooltip } from "./Tooltip";

interface CustomMultiSelectProps {
	ariaLabel?: string;
	className?: string;
	disabled?: boolean;
	onChange: (values: string[]) => void;
	/** When set, options for which `isRemovable` is true show an X that calls it. */
	onRemove?: (value: string) => void;
	options: SelectOption[];
	placeholder?: string;
	removeLabel?: string;
	isRemovable?: (value: string) => boolean;
	value: string[];
}

/** Multiple-choice twin of `CustomSelect`: same trigger and portal popover, one checkbox per option. */
export function CustomMultiSelect({
	ariaLabel,
	className,
	disabled = false,
	isRemovable,
	onChange,
	onRemove,
	options,
	placeholder = "—",
	removeLabel,
	value,
}: CustomMultiSelectProps) {
	const [open, setOpen] = useState(false);
	const [pos, setPos] = useState<DropdownPos>({ left: 0, maxHeight: 320, top: 0, width: 0 });
	const triggerRef = useRef<HTMLButtonElement>(null);
	const dropdownRef = useRef<HTMLDivElement>(null);

	const selectedLabels = options.filter(option => value.includes(option.value)).map(option => option.label);

	useEffect(() => {
		if (!open) return;
		const reposition = () => triggerRef.current && setPos(computePosition(triggerRef.current));
		function handleClick(event: MouseEvent) {
			const target = event.target as Node;
			if (!triggerRef.current?.contains(target) && !dropdownRef.current?.contains(target)) setOpen(false);
		}
		function handleKey(event: KeyboardEvent) {
			if (event.key === "Escape") setOpen(false);
		}
		reposition();
		document.addEventListener("mousedown", handleClick);
		document.addEventListener("keydown", handleKey);
		window.addEventListener("resize", reposition);
		window.addEventListener("scroll", reposition, true);
		return () => {
			document.removeEventListener("mousedown", handleClick);
			document.removeEventListener("keydown", handleKey);
			window.removeEventListener("resize", reposition);
			window.removeEventListener("scroll", reposition, true);
		};
	}, [open]);

	useEffect(() => {
		if (disabled) setOpen(false);
	}, [disabled]);

	function toggle(optionValue: string, checked: boolean) {
		onChange(checked ? [...new Set([...value, optionValue])] : value.filter(item => item !== optionValue));
	}

	return (
		<>
			<button
				aria-expanded={open}
				aria-haspopup="listbox"
				aria-label={ariaLabel}
				className={cn(
					"flex h-11 w-full cursor-pointer items-center justify-between rounded-md border border-border bg-surface px-3 text-card-foreground text-sm transition-[border-color,box-shadow] duration-300",
					"hover:border-foreground/40 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-1",
					"disabled:cursor-not-allowed disabled:border-border disabled:bg-muted disabled:text-muted-foreground disabled:opacity-70 disabled:hover:border-border",
					className,
				)}
				disabled={disabled}
				onClick={() => setOpen(current => !current)}
				ref={triggerRef}
				type="button"
			>
				<span className={cn("truncate", selectedLabels.length === 0 && "text-muted-foreground")}>
					{selectedLabels.length > 0 ? selectedLabels.join(", ") : placeholder}
				</span>
				<LuChevronDown
					className={cn(
						"ml-2 h-4 w-4 shrink-0 text-muted-foreground transition-transform",
						open && "rotate-180",
					)}
				/>
			</button>

			{open &&
				createPortal(
					<PopupFocusScope>
						<div
							aria-multiselectable
							className="flex flex-col overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-medium"
							onMouseDown={event => event.stopPropagation()}
							onTouchMove={event => event.stopPropagation()}
							onWheel={event => event.stopPropagation()}
							ref={dropdownRef}
							role="listbox"
							style={{
								bottom: pos.bottom,
								left: pos.left,
								maxHeight: pos.maxHeight,
								pointerEvents: "auto",
								position: "fixed",
								top: pos.top,
								width: pos.width,
								zIndex: 9999,
							}}
						>
							<ScrollArea className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
								{options.map(option => {
									const id = `multi-select-${option.value}`;
									return (
										<div
											className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-muted"
											key={option.value}
										>
											<Checkbox
												checked={value.includes(option.value)}
												id={id}
												onChange={event => toggle(option.value, event.currentTarget.checked)}
											/>
											<label className="min-w-0 flex-1 cursor-pointer truncate" htmlFor={id}>
												{option.label}
											</label>
											{onRemove && isRemovable?.(option.value) && (
												<Tooltip content={removeLabel ?? ""}>
													<button
														aria-label={removeLabel}
														className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-border hover:text-foreground"
														onClick={() => onRemove(option.value)}
														type="button"
													>
														<LuX aria-hidden className="size-4" />
													</button>
												</Tooltip>
											)}
										</div>
									);
								})}
							</ScrollArea>
						</div>
					</PopupFocusScope>,
					document.body,
				)}
		</>
	);
}
