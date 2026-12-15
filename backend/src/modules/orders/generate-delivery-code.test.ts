import { describe, expect, it } from "bun:test";
import { generateDeliveryCode } from "./generate-delivery-code";

describe("generateDeliveryCode", () => {
	it("always returns exactly four digits", () => {
		for (let i = 0; i < 500; i++) expect(generateDeliveryCode()).toMatch(/^\d{4}$/);
	});
});
