export interface DropdownPos {
	bottom?: number;
	left: number;
	maxHeight: number;
	top?: number;
	width: number;
}

export const DROPDOWN_MAX_HEIGHT = 320;
const DROPDOWN_GAP = 4;
const VIEWPORT_MARGIN = 8;

/** Places the popup under the trigger, flipping above it when there is more room there. */
export function computePosition(trigger: HTMLElement): DropdownPos {
	const rect = trigger.getBoundingClientRect();
	const below = window.innerHeight - rect.bottom - DROPDOWN_GAP - VIEWPORT_MARGIN;
	const above = rect.top - DROPDOWN_GAP - VIEWPORT_MARGIN;
	const flip = below < Math.min(DROPDOWN_MAX_HEIGHT, 220) && above > below;
	const maxHeight = Math.max(120, Math.min(DROPDOWN_MAX_HEIGHT, flip ? above : below));
	const left = Math.max(
		VIEWPORT_MARGIN,
		Math.min(rect.left, window.innerWidth - rect.width - VIEWPORT_MARGIN),
	);

	return flip
		? { bottom: window.innerHeight - rect.top + DROPDOWN_GAP, left, maxHeight, width: rect.width }
		: { left, maxHeight, top: rect.bottom + DROPDOWN_GAP, width: rect.width };
}
