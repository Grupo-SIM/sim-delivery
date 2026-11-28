import { describe, expect, it } from "bun:test";
import { isWithinAvailability } from "./availabilityWindow";

const hours = Array.from({ length: 7 }, (_, weekday) => ({
	closed: false,
	closesAt: "22:00",
	opensAt: "10:00",
	weekday,
}));
const at = (time: string) => new Date(`2026-11-27T${time}:00-03:00`);
const tz = "America/Sao_Paulo";

describe("isWithinAvailability", () => {
	it("is always visible without a window", () => {
		expect(isWithinAvailability({ availableFrom: null, availableUntil: null }, hours, at("03:00"), tz)).toBe(true);
	});

	it("defaults the missing bound to the unit's opening/closing time", () => {
		const window = { availableFrom: "18:00", availableUntil: null };
		expect(isWithinAvailability(window, hours, at("17:59"), tz)).toBe(false);
		expect(isWithinAvailability(window, hours, at("21:59"), tz)).toBe(true);
		expect(isWithinAvailability(window, hours, at("22:00"), tz)).toBe(false);
		const morning = { availableFrom: null, availableUntil: "12:00" };
		expect(isWithinAvailability(morning, hours, at("09:00"), tz)).toBe(false);
		expect(isWithinAvailability(morning, hours, at("11:00"), tz)).toBe(true);
	});

	it("supports windows crossing midnight", () => {
		const window = { availableFrom: "22:00", availableUntil: "02:00" };
		expect(isWithinAvailability(window, [], at("23:00"), tz)).toBe(true);
		expect(isWithinAvailability(window, [], at("01:00"), tz)).toBe(true);
		expect(isWithinAvailability(window, [], at("12:00"), tz)).toBe(false);
	});
});
