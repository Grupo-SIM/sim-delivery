import type { Locator, Page } from "@playwright/test";
import { type App, expect } from "./app";

/** Presses a button once it is available: the forms take a moment to accept what was typed. */
export async function press(button: Locator) {
	await expect(button).toBeEnabled();
	await button.press("Enter");
}

/** Still refused after the form received what was typed, which takes a moment. */
export async function staysDisabled(button: Locator) {
	await button.page().waitForTimeout(500);
	await expect(button).toBeDisabled();
}

/** Chooses an option of a `CustomSelect`. */
export async function choose(trigger: Locator, option: string) {
	await trigger.press("Enter");
	await trigger.page().getByRole("listbox").getByRole("option", { exact: true, name: option }).click();
	await expect(trigger).toContainText(option);
}

/** The message shown in the corner after an action. */
export const toast = (page: Page, text: string) =>
	expect(page.locator(".Toastify").getByText(text, { exact: true })).toBeVisible();

/** The dialog that stops the user until "OK"; closes it. */
export async function dismissAlert(page: Page, text: string) {
	const alert = page.getByRole("dialog").filter({ hasText: text });
	// The client repeats a PUT or DELETE that fails.
	await expect(alert).toBeVisible({ timeout: 15_000 });
	await alert.getByRole("button", { exact: true, name: "OK" }).press("Enter");
	await expect(alert).toBeHidden();
}

/** Destructive buttons act on the second press; `confirm` is the name of the button after the first. */
export async function confirmTwice(scope: Locator, name: string, confirm = name) {
	await scope.getByRole("button", { exact: true, name }).press("Enter");
	await scope.getByRole("button", { exact: true, name: confirm }).press("Enter");
}

/** A modal closes with its own button, with Esc and with the back button of the browser, staying on the screen. */
export async function closesEveryWay(
	page: Page,
	{ cancel, open, title }: { cancel: string; open: Locator; title: string },
) {
	const modal = page.getByRole("dialog", { exact: true, name: title });
	const before = page.url();
	const ways = [
		() => modal.getByRole("button", { exact: true, name: cancel }).press("Enter"),
		() => page.keyboard.press("Escape"),
		() => page.goBack(),
	];
	for (const close of ways) {
		await open.press("Enter");
		await expect(modal).toBeVisible();
		await expect(page).not.toHaveURL(before);
		// Ready for the keyboard only after it receives the focus.
		await expect.poll(() => modal.evaluate(element => element.contains(document.activeElement))).toBe(true);
		await close();
		await expect(modal).toBeHidden();
		await expect(page).toHaveURL(before);
	}
}

/** The gray blocks shown while the data is on its way. */
export const skeletons = (page: Page) => page.locator("main").last().locator(".animate-pulse");

/** The first request held shows the skeleton; failing, it shows the error. Leaves the operation working again. */
export async function loadsAndFails(
	app: App,
	{ error, key, path }: { error: string; key: string; path: string },
) {
	const release = app.api.hold(key);
	const recover = app.api.fail(key, 500);
	await app.goto(path);
	await expect(skeletons(app.page).first()).toBeVisible();
	await expect(app.page.getByText(error)).toBeHidden();
	release();
	// Three retries happen first.
	await expect(app.page.getByText(error)).toBeVisible({ timeout: 20_000 });
	await expect(skeletons(app.page)).toHaveCount(0);
	recover();
}

/** The dashboard and the order board are proved elsewhere: here they are only where a refused account lands. */
export function silencePanelHome(app: App) {
	for (const key of [
		"GET /reports/summary",
		"GET /reports/best-sellers",
		"GET /reports/dashboard-analytics",
		"GET /orders",
	])
		app.api.fail(key, 503);
}
