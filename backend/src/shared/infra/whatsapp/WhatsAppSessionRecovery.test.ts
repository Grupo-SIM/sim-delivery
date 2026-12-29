import { expect, it } from "bun:test";
import { WhatsAppSessionRecovery } from "./WhatsAppSessionRecovery";

it("retries each session after one minute", () => {
	let now = 0;
	const recovery = new WhatsAppSessionRecovery(() => now);
	expect(recovery.shouldRestart("unit")).toBe(true);
	expect(recovery.shouldRestart("unit")).toBe(false);
	expect(recovery.shouldRestart("company")).toBe(true);
	now = 59_999;
	expect(recovery.shouldRestart("unit")).toBe(false);
	now = 60_000;
	expect(recovery.shouldRestart("unit")).toBe(true);
});
