import { defineConfig, devices } from "@playwright/test";

// No web server: the scenarios answer every request themselves (see tests/browser/support/app.ts).
export default defineConfig({
	forbidOnly: !!process.env.CI,
	fullyParallel: true,
	// One folder per run (scripts/test-browser.ts): Playwright empties it at the start.
	outputDir: process.env.PLAYWRIGHT_RESULTS || "./test-results/manual",
	projects: [
		{ name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { height: 900, width: 1280 } } },
		{ name: "mobile", use: { ...devices["Pixel 7"], viewport: { height: 844, width: 390 } } },
	],
	testDir: "./tests/browser",
	timeout: 30_000,
	use: {
		launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH },
		trace: "retain-on-failure",
	},
	// Set by scripts/browser-budget.ts; browser runs stay at one worker unless explicitly budgeted otherwise.
	workers: Number(process.env.PLAYWRIGHT_WORKERS ?? 1),
});
