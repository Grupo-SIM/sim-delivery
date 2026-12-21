const MINUTE_MS = 60_000;

export interface EstimateRange {
	max: number | null;
	min: number | null;
}

export interface EstimateMinutes {
	maxMinutes: number;
	minMinutes: number;
}

/** Total minutes from payment confirmation to handover: preparation plus (for deliveries) the
 * transport time. A side with a single bound uses it for both ends; null when nothing is configured. */
export function estimateTotalMinutes(prep: EstimateRange, transport: EstimateRange | null): EstimateMinutes | null {
	const minMinutes = (prep.min ?? prep.max ?? 0) + (transport ? (transport.min ?? transport.max ?? 0) : 0);
	const maxMinutes = (prep.max ?? prep.min ?? 0) + (transport ? (transport.max ?? transport.min ?? 0) : 0);

	return maxMinutes > 0 ? { maxMinutes: Math.max(maxMinutes, minMinutes), minMinutes } : null;
}

export interface EstimateWindow {
	from: Date;
	prepEnd: Date;
	to: Date;
}

/** Freezes the customer-facing window at payment confirmation. `prepEnd` is the planned end of the kitchen phase,
 * the baseline later kitchen adjustments are compared against. */
export function freezeEstimateWindow(
	confirmedAt: Date,
	total: EstimateMinutes,
	prepMaxMinutes: number,
): EstimateWindow {
	return {
		from: new Date(confirmedAt.getTime() + total.minMinutes * MINUTE_MS),
		prepEnd: new Date(confirmedAt.getTime() + Math.min(prepMaxMinutes, total.maxMinutes) * MINUTE_MS),
		to: new Date(confirmedAt.getTime() + total.maxMinutes * MINUTE_MS),
	};
}

/** A kitchen adjustment only moves the window when it pushes the end of preparation past the planned one
 * (a real delay, shifting the whole window by that delta). Faster-than-planned preparation never moves the
 * window earlier: the customer keeps the first promise. */
export function shiftEstimateWindow(
	window: { from: Date; prepEnd: Date; to: Date },
	newPrepEnd: Date,
): { from: Date; prepEnd: Date; to: Date } | null {
	const delta = newPrepEnd.getTime() - window.prepEnd.getTime();
	if (delta <= 0) return null;

	return {
		from: new Date(window.from.getTime() + delta),
		prepEnd: newPrepEnd,
		to: new Date(window.to.getTime() + delta),
	};
}
