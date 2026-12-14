import { describe, expect, it } from "bun:test";
import { completeUnitWhere, isUnitCnpjMissing } from "./resolve-cnpj";

describe("unit CNPJ completeness", () => {
	it("requires the unit document when orders or withdrawals use it", () => {
		expect(isUnitCnpjMissing({ orderCnpjSource: "UNIT", withdrawalCnpjSource: "COMPANY" }, null)).toBe(true);
		expect(isUnitCnpjMissing({ orderCnpjSource: "COMPANY", withdrawalCnpjSource: "UNIT" }, "  ")).toBe(true);
		expect(isUnitCnpjMissing({ orderCnpjSource: "UNIT", withdrawalCnpjSource: "UNIT" }, "11222333000181")).toBe(false);
		expect(isUnitCnpjMissing({ orderCnpjSource: "COMPANY", withdrawalCnpjSource: "COMPANY" }, null)).toBe(false);
	});

	it("filters incomplete units only when a unit document is required", () => {
		expect(completeUnitWhere({ orderCnpjSource: "UNIT", withdrawalCnpjSource: "COMPANY" })).toHaveProperty("AND");
		expect(completeUnitWhere({ orderCnpjSource: "COMPANY", withdrawalCnpjSource: "COMPANY" })).toEqual({});
	});
});
