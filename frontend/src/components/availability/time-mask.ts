/** Rejects hours above 23 and minutes above 59 while typing "HHmm" digits. */
export function isAllowedTime({ value }: { value: string }) {
	if (value.length < 2) return true;
	if (Number(value.slice(0, 2)) > 23) return false;
	if (value.length < 4) return true;
	return Number(value.slice(2, 4)) <= 59;
}

export function toTimeString(digits: string) {
	return digits.length === 4 ? `${digits.slice(0, 2)}:${digits.slice(2, 4)}` : null;
}

export function toDigits(time: string | null | undefined) {
	return (time ?? "").replace(":", "");
}
