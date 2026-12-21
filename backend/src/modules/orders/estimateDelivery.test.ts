import { describe, expect, it } from "bun:test";
import { estimateTotalMinutes, freezeEstimateWindow, shiftEstimateWindow } from "./estimateDelivery";

describe("estimateTotalMinutes", () => {
	it("sums preparation and transport", () => {
		expect(estimateTotalMinutes({ max: 20, min: 10 }, { max: 40, min: 30 })).toEqual({ maxMinutes: 60, minMinutes: 40 });
	});

	it("uses the single bound for both ends and ignores transport for pickup", () => {
		expect(estimateTotalMinutes({ max: null, min: 15 }, null)).toEqual({ maxMinutes: 15, minMinutes: 15 });
	});

	it("returns null when nothing is configured", () => {
		expect(estimateTotalMinutes({ max: null, min: null }, { max: null, min: null })).toBeNull();
	});
});

describe("estimate window", () => {
	const confirmedAt = new Date("2026-12-21T21:00:00Z");
	const window = freezeEstimateWindow(confirmedAt, { maxMinutes: 60, minMinutes: 30 }, 20);

	it("freezes from, to and planned prep end", () => {
		expect(window.from.toISOString()).toBe("2026-12-21T21:30:00.000Z");
		expect(window.to.toISOString()).toBe("2026-12-21T22:00:00.000Z");
		expect(window.prepEnd.toISOString()).toBe("2026-12-21T21:20:00.000Z");
	});

	it("shifts the whole window by a real delay", () => {
		const shifted = shiftEstimateWindow(window, new Date("2026-12-21T21:35:00Z"));
		expect(shifted?.from.toISOString()).toBe("2026-12-21T21:45:00.000Z");
		expect(shifted?.to.toISOString()).toBe("2026-12-21T22:15:00.000Z");
	});

	it("keeps the window when the adjustment is not a delay", () => {
		expect(shiftEstimateWindow(window, new Date("2026-12-21T21:10:00Z"))).toBeNull();
		expect(shiftEstimateWindow(window, window.prepEnd)).toBeNull();
	});
});
