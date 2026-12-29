import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LuCalendarDays, LuChevronLeft, LuChevronRight } from "react-icons/lu";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { cn } from "@/lib/utils";

interface DateRange {
	endDate: string;
	startDate: string;
}

interface DashboardDateRangePickerProps {
	inline?: boolean;
	onChange: (range: DateRange) => void;
	placeholder?: string;
	presetOptions?: { label: string; value: string }[];
	onPresetChange?: (preset: string) => void;
	presetValue?: string;
	value: DateRange | null;
}

function formatDate(date: Date) {
	return [
		date.getFullYear(),
		String(date.getMonth() + 1).padStart(2, "0"),
		String(date.getDate()).padStart(2, "0"),
	].join("-");
}

function formatRange(range: DateRange) {
	const formatter = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
	return `${formatter.format(new Date(`${range.startDate}T12:00:00`))} – ${formatter.format(new Date(`${range.endDate}T12:00:00`))}`;
}

function getPresetRange(preset: string, today = new Date()): DateRange | null {
	const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
	const end = new Date(start);

	switch (preset) {
		case "today":
			break;
		case "yesterday":
			start.setDate(start.getDate() - 1);
			end.setDate(end.getDate() - 1);
			break;
		case "week":
			start.setDate(start.getDate() - 6);
			break;
		case "month":
			start.setDate(1);
			end.setFullYear(today.getFullYear(), today.getMonth() + 1, 0);
			break;
		case "lastMonth":
			start.setFullYear(today.getFullYear(), today.getMonth() - 1, 1);
			end.setFullYear(today.getFullYear(), today.getMonth(), 0);
			break;
		case "quarter":
			start.setFullYear(today.getFullYear(), Math.floor(today.getMonth() / 3) * 3, 1);
			end.setFullYear(today.getFullYear(), Math.floor(today.getMonth() / 3) * 3 + 3, 0);
			break;
		case "semester":
			start.setFullYear(today.getFullYear(), today.getMonth() < 6 ? 0 : 6, 1);
			end.setFullYear(today.getFullYear(), today.getMonth() < 6 ? 6 : 12, 0);
			break;
		case "year":
			start.setFullYear(today.getFullYear(), 0, 1);
			end.setFullYear(today.getFullYear(), 11, 31);
			break;
		default:
			return null;
	}

	return { endDate: formatDate(end), startDate: formatDate(start) };
}

export function DashboardDateRangePicker({
	inline = false,
	onChange,
	onPresetChange,
	placeholder,
	presetOptions,
	presetValue,
	value,
}: DashboardDateRangePickerProps) {
	const containerRef = useRef<HTMLDivElement>(null);
	const [open, setOpen] = useState(inline);
	const [calendarMonth, setCalendarMonth] = useState(() => new Date());
	const [draftStartDate, setDraftStartDate] = useState<string | null>(null);
	const [draftEndDate, setDraftEndDate] = useState<string | null>(null);
	const [hoveredDate, setHoveredDate] = useState<string | null>(null);
	const days = useMemo(() => {
		const firstOfMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1);
		const firstVisibleDate = new Date(firstOfMonth);
		firstVisibleDate.setDate(firstOfMonth.getDate() - firstOfMonth.getDay());
		const lastOfMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 0);
		const visibleWeekCount = Math.ceil((firstOfMonth.getDay() + lastOfMonth.getDate()) / 7);

		return Array.from({ length: visibleWeekCount * 7 }, (_, index) => {
			const date = new Date(firstVisibleDate);
			date.setDate(firstVisibleDate.getDate() + index);
			return date;
		});
	}, [calendarMonth]);

	const committedRange =
		value ?? (presetValue && presetValue !== "custom" ? getPresetRange(presetValue) : null);
	const selectionStartDate = draftStartDate ?? committedRange?.startDate ?? null;
	const selectionEndDate = draftStartDate ? draftEndDate : (committedRange?.endDate ?? null);

	const resetDraft = useCallback(() => {
		setDraftStartDate(null);
		setDraftEndDate(null);
		setHoveredDate(null);
	}, []);

	function openCalendar() {
		const initialDate = committedRange?.startDate;
		if (initialDate) {
			const date = new Date(`${initialDate}T12:00:00`);
			setCalendarMonth(new Date(date.getFullYear(), date.getMonth(), 1));
		}
		resetDraft();
		setOpen(true);
	}

	const closeCalendar = useCallback(() => {
		resetDraft();
		setOpen(false);
	}, [resetDraft]);

	useEffect(() => {
		if (!open || inline) return;

		function closeOnOutsideClick(event: MouseEvent) {
			if (!containerRef.current?.contains(event.target as Node)) closeCalendar();
		}

		function closeOnEscape(event: KeyboardEvent) {
			if (event.key === "Escape") closeCalendar();
		}

		document.addEventListener("mousedown", closeOnOutsideClick);
		document.addEventListener("keydown", closeOnEscape);
		return () => {
			document.removeEventListener("mousedown", closeOnOutsideClick);
			document.removeEventListener("keydown", closeOnEscape);
		};
	}, [open, inline, closeCalendar]);

	function selectDay(date: Date) {
		const nextDate = formatDate(date);
		if (!draftStartDate || draftEndDate) {
			setDraftStartDate(nextDate);
			setDraftEndDate(null);
			setHoveredDate(null);
			return;
		}

		const range =
			nextDate < draftStartDate
				? { endDate: draftStartDate, startDate: nextDate }
				: { endDate: nextDate, startDate: draftStartDate };
		onChange(range);
		closeCalendar();
	}

	function selectPreset(nextPreset: string) {
		resetDraft();
		onPresetChange?.(nextPreset);
		closeCalendar();
	}

	const label = committedRange
		? formatRange(committedRange)
		: (presetOptions?.find(option => option.value === presetValue && option.value !== "custom")?.label ??
			placeholder);

	const calendar = (
		<div
			className={cn(
				!inline &&
					"absolute left-0 z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-medium sm:right-0 sm:left-auto",
				inline && "p-3",
			)}
			role="dialog"
		>
			<div className="mb-3 flex items-center justify-between">
				<button
					aria-label="Mês anterior"
					className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-input hover:bg-muted"
					onClick={() => setCalendarMonth(month => new Date(month.getFullYear(), month.getMonth() - 1, 1))}
					type="button"
				>
					<LuChevronLeft className="h-4 w-4" />
				</button>
				<strong className="text-sm capitalize">
					{new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" }).format(calendarMonth)}
				</strong>
				<button
					aria-label="Próximo mês"
					className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-input hover:bg-muted"
					onClick={() => setCalendarMonth(month => new Date(month.getFullYear(), month.getMonth() + 1, 1))}
					type="button"
				>
					<LuChevronRight className="h-4 w-4" />
				</button>
			</div>
			<div className="grid grid-cols-7 gap-1 text-center text-muted-foreground text-xs">
				{["D", "S", "T", "Q", "Q", "S", "S"].map((day, index) => (
					<span key={`${day}-${index}`}>{day}</span>
				))}
			</div>
			<div className="mt-1 grid grid-cols-7 gap-1">
				{days.map(date => {
					const dateValue = formatDate(date);
					const inMonth = date.getMonth() === calendarMonth.getMonth();
					const isStartDate = dateValue === selectionStartDate;
					const isEndDate = dateValue === selectionEndDate;
					const isHoveredEndDate = Boolean(draftStartDate && !draftEndDate && dateValue === hoveredDate);
					const rangeEndDate = draftStartDate && !draftEndDate ? hoveredDate : selectionEndDate;
					const withinRange = Boolean(
						selectionStartDate &&
							rangeEndDate &&
							dateValue > (selectionStartDate < rangeEndDate ? selectionStartDate : rangeEndDate) &&
							dateValue < (selectionStartDate < rangeEndDate ? rangeEndDate : selectionStartDate),
					);

					return (
						<button
							className={cn(
								"h-9 cursor-pointer rounded text-sm transition-colors hover:bg-muted",
								!inMonth && "text-muted-foreground",
								withinRange && "bg-primary/10",
								isStartDate && "bg-warning font-semibold text-warning-foreground hover:bg-warning",
								isEndDate &&
									!draftStartDate &&
									"bg-primary font-semibold text-primary-foreground hover:bg-primary",
								isHoveredEndDate && "bg-primary font-semibold text-primary-foreground hover:bg-primary",
							)}
							key={dateValue}
							onClick={() => selectDay(date)}
							onMouseEnter={() => draftStartDate && !draftEndDate && setHoveredDate(dateValue)}
							type="button"
						>
							{date.getDate()}
						</button>
					);
				})}
			</div>
			<p className="mt-3 text-muted-foreground text-xs">
				{draftStartDate && !draftEndDate ? "Selecione a data final." : "Selecione a data inicial e a final."}
			</p>
			{presetOptions && onPresetChange && presetValue && (
				<div className="mt-3 border-border border-t pt-3">
					<CustomSelect
						ariaLabel="Período"
						onChange={selectPreset}
						options={presetOptions}
						value={presetValue}
					/>
				</div>
			)}
		</div>
	);

	if (inline) return calendar;

	return (
		<div className="relative" ref={containerRef}>
			<button
				aria-expanded={open}
				aria-haspopup="dialog"
				className="flex h-11 min-w-48 cursor-pointer items-center gap-2 rounded-xl border border-input bg-background px-3 font-semibold text-sm shadow-sm outline-none ring-offset-background transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
				onClick={() => (open ? closeCalendar() : openCalendar())}
				type="button"
			>
				<LuCalendarDays className="h-4 w-4 text-muted-foreground" />
				<span>{label}</span>
			</button>
			{open && calendar}
		</div>
	);
}
