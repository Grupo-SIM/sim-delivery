export type CnpjSource = "COMPANY" | "UNIT";

export const cnpjSources = ["UNIT", "COMPANY"] as const satisfies readonly CnpjSource[];

/**
 * Picks the document to use for orders or withdrawals. `UNIT` prefers the unit document and falls back to the
 * company's; `COMPANY` prefers the company's and falls back to the unit's. Returns null when neither exists.
 */
export function resolveCnpj(source: string, unitCnpj: string | null | undefined, companyCnpj: string | null | undefined): string | null {
	const unit = unitCnpj?.trim() || null;
	const company = companyCnpj?.trim() || null;
	return source === "COMPANY" ? company ?? unit : unit ?? company;
}

/** The company can use the financial integration with its own document, or with each unit's when units carry theirs. */
export function hasFinancialDocument(company: { cnpj: string | null; cnpjSource: string }): boolean {
	return Boolean(company.cnpj?.trim()) || company.cnpjSource !== "COMPANY";
}

interface CnpjSourceSettings {
	cnpjSource: string;
}

/** A unit must carry its own document whenever orders or withdrawals are identified by the unit document. */
export function requiresUnitCnpj(company: CnpjSourceSettings): boolean {
	return company.cnpjSource !== "COMPANY";
}

/** Whether the unit lacks the own document the company's settings require; such a unit is incomplete. */
export function isUnitCnpjMissing(company: CnpjSourceSettings, unitCnpj: string | null | undefined): boolean {
	return requiresUnitCnpj(company) && !unitCnpj?.trim();
}

/** Prisma `where` fragment that keeps only complete units (a no-op when the company does not require unit documents). */
export function completeUnitWhere(company: CnpjSourceSettings) {
	return requiresUnitCnpj(company) ? { AND: [{ cnpj: { not: null } }, { cnpj: { not: "" } }] } : {};
}
