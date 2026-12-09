const storageKey = "last-accessed-unit";

/** Remembers the unit slug the visitor last opened so phone login can reach them through that unit's WhatsApp. */
export function rememberAccessedUnit(unitSlug: string): void {
	try {
		localStorage.setItem(storageKey, unitSlug);
	} catch {
		// Storage can be blocked (private mode); the backend falls back to the last order or the company.
	}
}

export function getAccessedUnit(): string | undefined {
	try {
		return localStorage.getItem(storageKey) || undefined;
	} catch {
		return undefined;
	}
}
