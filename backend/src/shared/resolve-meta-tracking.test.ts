import { describe, expect, it } from "bun:test";
import { resolveMetaTracking } from "./resolve-meta-tracking";

describe("resolveMetaTracking", () => {
	it("uses unit settings when both company and unit are configured", () => {
		expect(
			resolveMetaTracking(
				{ metaCapiToken: "company-token", metaPixelId: "111" },
				{ metaCapiToken: "unit-token", metaPixelId: "222" },
			),
		).toEqual({ metaCapiToken: "unit-token", metaPixelId: "222" });
	});

	it("falls back to company settings when unit settings are null", () => {
		expect(
			resolveMetaTracking(
				{ metaCapiToken: "company-token", metaPixelId: "111" },
				{ metaCapiToken: null, metaPixelId: null },
			),
		).toEqual({ metaCapiToken: "company-token", metaPixelId: "111" });
	});

	it("allows partial override (unit pixel with company token, or vice versa)", () => {
		expect(
			resolveMetaTracking(
				{ metaCapiToken: "company-token", metaPixelId: "111" },
				{ metaCapiToken: null, metaPixelId: "222" },
			),
		).toEqual({ metaCapiToken: "company-token", metaPixelId: "222" });

		expect(
			resolveMetaTracking(
				{ metaCapiToken: "company-token", metaPixelId: "111" },
				{ metaCapiToken: "unit-token", metaPixelId: null },
			),
		).toEqual({ metaCapiToken: "unit-token", metaPixelId: "111" });
	});

	it("uses unit settings even when company has none", () => {
		expect(
			resolveMetaTracking(
				{ metaCapiToken: null, metaPixelId: null },
				{ metaCapiToken: "unit-token", metaPixelId: "222" },
			),
		).toEqual({ metaCapiToken: "unit-token", metaPixelId: "222" });
	});
});
