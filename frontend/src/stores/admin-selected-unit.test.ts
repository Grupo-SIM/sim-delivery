import { beforeEach, describe, expect, it } from "bun:test";

import { installLocalStorageStub } from "./tests/local-storage-stub";

const local = installLocalStorageStub();
const session = new Map<string, string>();
Object.defineProperty(globalThis, "sessionStorage", {
	configurable: true,
	value: {
		getItem: (key: string) => session.get(key) ?? null,
		setItem: (key: string, value: string) => session.set(key, value),
	},
});
const { ALL_UNITS, useAdminSelectedUnitStore } = await import("./admin-selected-unit");

describe("admin selected unit store", () => {
	beforeEach(() => {
		local.clear();
		session.clear();
		useAdminSelectedUnitStore.setState({ unitId: ALL_UNITS });
	});

	it("defaults to all units", () => {
		expect(useAdminSelectedUnitStore.getState().unitId).toBe(ALL_UNITS);
	});

	it("stores the selected unit per tab and records it as latest", () => {
		useAdminSelectedUnitStore.getState().setUnitId("unit_1");

		expect(useAdminSelectedUnitStore.getState().unitId).toBe("unit_1");
		expect(session.get("admin-selected-unit")).toBe("unit_1");
		expect(local.get("admin-selected-unit-latest")).toBe("unit_1");
	});

	it("clears back to all units", () => {
		useAdminSelectedUnitStore.getState().setUnitId("unit_1");
		useAdminSelectedUnitStore.getState().clear();

		expect(useAdminSelectedUnitStore.getState().unitId).toBe(ALL_UNITS);
	});
});
