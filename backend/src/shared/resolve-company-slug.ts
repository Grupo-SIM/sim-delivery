export function resolveCompanySlug(slug?: string | null): string | undefined {
	return slug?.trim() || process.env.COMPANY_SLUG?.trim() || undefined;
}
