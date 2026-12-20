import { Button } from "@/components/ui/button";

interface ModeToggleOption<Value extends string> {
	label: string;
	value: Value;
}

interface ModeToggleProps<Value extends string> {
	onChange: (value: Value) => void;
	options: ModeToggleOption<Value>[];
	value: Value;
}

/** Two-or-more option segmented switch built from buttons; the selected option is filled. */
export function ModeToggle<Value extends string>({ onChange, options, value }: ModeToggleProps<Value>) {
	return (
		<div className="flex gap-2">
			{options.map(option => (
				<Button
					key={option.value}
					onClick={() => onChange(option.value)}
					size="sm"
					type="button"
					variant={option.value === value ? "default" : "outline"}
				>
					{option.label}
				</Button>
			))}
		</div>
	);
}
