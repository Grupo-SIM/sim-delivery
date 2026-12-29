import { defineConfig, devices } from "@playwright/test";

// No web server: the scenarios answer every request themselves (see tests/browser/support/storefront.ts).
export default defineConfig({
	forbidOnly: !!process.env.CI,
	fullyParallel: true,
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
	workers: 2,
});
