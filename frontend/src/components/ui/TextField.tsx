import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDebouncedInput } from "@/hooks/use-debounced-input";

interface TextFieldProps extends Omit<ComponentPropsWithoutRef<"input">, "onChange" | "value"> {
	/** Rendered inside the input, aligned to its right edge (e.g. an inline action button). */
	endAdornment?: ReactNode;
	label: ReactNode;
	onValueChange: (value: string) => void;
	value: string;
}

export function TextField({
	endAdornment,
	label,
	onBlur,
	onKeyDown,
	onValueChange,
	type = "text",
	value,
	...props
}: TextFieldProps) {
	const shouldDebounce = type === "text" || type === "search";
	const [localValue, setLocalValue, flushLocalValue] = useDebouncedInput(value, onValueChange);
	const inputValue = shouldDebounce ? localValue : value;

	return (
		<Label>
			{label}
			<div className="relative">
				<Input
					className={endAdornment ? "pr-28" : undefined}
					onBlur={event => {
						if (shouldDebounce) flushLocalValue();
						onBlur?.(event);
					}}
					onChange={event => {
						const next = event.currentTarget.value;
						if (shouldDebounce) {
							setLocalValue(next);
							return;
						}
						onValueChange(next);
					}}
					onKeyDown={event => {
						// Enter submits the form right away, before the delayed value would arrive.
						if (shouldDebounce && event.key === "Enter") flushLocalValue();
						onKeyDown?.(event);
					}}
					type={type}
					value={inputValue}
					{...props}
				/>
				{endAdornment && <div className="absolute top-1/2 right-1.5 -translate-y-1/2">{endAdornment}</div>}
			</div>
		</Label>
	);
}
