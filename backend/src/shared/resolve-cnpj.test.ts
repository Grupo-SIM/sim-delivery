import { describe, expect, it } from "bun:test";
import { completeUnitWhere, hasFinancialDocument, isUnitCnpjMissing } from "./resolve-cnpj";

describe("unit CNPJ completeness", () => {
	it("requires the unit document when the source is the unit", () => {
		expect(isUnitCnpjMissing({ cnpjSource: "UNIT" }, null)).toBe(true);
		expect(isUnitCnpjMissing({ cnpjSource: "UNIT" }, "  ")).toBe(true);
		expect(isUnitCnpjMissing({ cnpjSource: "UNIT" }, "11222333000181")).toBe(false);
		expect(isUnitCnpjMissing({ cnpjSource: "COMPANY" }, null)).toBe(false);
	});

	it("filters incomplete units only when a unit document is required", () => {
		expect(completeUnitWhere({ cnpjSource: "UNIT" })).toHaveProperty("AND");
		expect(completeUnitWhere({ cnpjSource: "COMPANY" })).toEqual({});
	});

	it("does not need a company document when each unit has its own", () => {
		expect(hasFinancialDocument({ cnpj: null, cnpjSource: "UNIT" })).toBe(true);
		expect(hasFinancialDocument({ cnpj: null, cnpjSource: "COMPANY" })).toBe(false);
		expect(hasFinancialDocument({ cnpj: "11222333000181", cnpjSource: "COMPANY" })).toBe(true);
	});
});
