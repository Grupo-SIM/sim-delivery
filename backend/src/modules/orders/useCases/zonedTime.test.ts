import { describe, expect, it } from "bun:test";
import { toWallClock, wallClockFields, zonedDate, zonedParts } from "./zonedTime";

const RECIFE = "America/Recife";
const NEW_YORK = "America/New_York";
/** 22:30 of Saturday in Recife, already Sunday in UTC. */
const lateSaturday = new Date("2026-03-22T01:30:00.700Z");
describe("store time", () => {
	it("finds the instant a store clock shows a time, across daylight saving changes", () => {
		expect(zonedDate(2026, 2, 21, 22, 30, RECIFE).toISOString()).toBe("2026-03-22T01:30:00.000Z");
		expect(zonedDate(2026, 2, 21, undefined, undefined, RECIFE).toISOString()).toBe(
			"2026-03-21T03:00:00.000Z",
		);
		// New York moved from UTC-5 to UTC-4 on March 8th, at 2:00.
		expect(zonedDate(2026, 2, 8, 1, 0, NEW_YORK).toISOString()).toBe("2026-03-08T06:00:00.000Z");
		expect(zonedDate(2026, 2, 8, 4, 0, NEW_YORK).toISOString()).toBe("2026-03-08T08:00:00.000Z");
	});

	it("reads the day of the store, not of the server", () => {
		expect(zonedParts(lateSaturday, RECIFE)).toEqual({ day: 21, month: 2, year: 2026 });
		expect(zonedParts(lateSaturday, "UTC")).toEqual({ day: 22, month: 2, year: 2026 });
		expect(wallClockFields(lateSaturday, RECIFE)).toEqual({
			day: 21,
			hour: 22,
			month: 2,
			weekday: 6,
			year: 2026,
		});
	});

	it("shifts an instant to the store clock for spreadsheets, keeping the fraction of a second", () => {
		expect(toWallClock(lateSaturday, RECIFE).toISOString()).toBe("2026-03-21T22:30:00.700Z");
	});

	for (const timeZone of [undefined, "Mars/Olympus"])
		it(`uses the server time with ${timeZone ?? "no"} time zone`, () => {
			const date = lateSaturday;
			const day = { day: date.getDate(), month: date.getMonth(), year: date.getFullYear() };
			expect(zonedDate(2026, 2, 21, 21, 30, timeZone)).toEqual(new Date(2026, 2, 21, 21, 30));
			expect(zonedParts(date, timeZone)).toEqual(day);
			expect(wallClockFields(date, timeZone)).toEqual({
				...day,
				hour: date.getHours(),
				weekday: date.getDay(),
			});
			expect(toWallClock(date, timeZone)).toEqual(date);
		});

	it("does not take UTC for the server time when the time zone is invalid", () => {
		// Its own process: `bun test` runs in UTC, and Bun may ignore a TZ changed after start.
		const script = `import { wallClockFields } from ${JSON.stringify(`${import.meta.dir}/zonedTime`)};
			console.log(JSON.stringify(wallClockFields(new Date("${lateSaturday.toISOString()}"), "Mars/Olympus")));`;
		const { stdout } = Bun.spawnSync([process.execPath, "-e", script], {
			env: { TZ: NEW_YORK } as unknown as NodeJS.ProcessEnv,
		});
		expect(JSON.parse(stdout.toString())).toEqual({ day: 21, hour: 21, month: 2, weekday: 6, year: 2026 });
	});
});
