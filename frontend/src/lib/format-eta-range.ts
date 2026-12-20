/** Formats an ETA as "20–30 min", or "30 min" when only one bound is set or both are equal. */
export function formatEtaRange(min?: number | string | null, max?: number | string | null): string | null {
	const low = min != null ? Number(min) : null;
	const high = max != null ? Number(max) : null;

	if (low === null && high === null) return null;
	if (low === null || high === null || low === high) return `${low ?? high} min`;

	return `${low}–${high} min`;
}
