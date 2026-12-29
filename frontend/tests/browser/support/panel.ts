import type { Locator, Page } from "@playwright/test";
import { type App, expect } from "./app";

/** Picks the unit of the panel before it loads, as the sidebar would. "" is every unit. */
export const selectUnit = (page: Page, unitId: string) =>
	page.addInitScript(id => sessionStorage.setItem("admin-selected-unit", id), unitId);

/** Chooses an option of a `CustomSelect`; the list opens outside the form. */
export async function choose(select: Locator, option: string) {
	await select.click();
	await select.page().getByRole("listbox").getByRole("option", { exact: true, name: option }).click();
	await expect(select).toHaveText(option);
}

/** Replaces the number of a `NumericInput`, which fills from the right: "1050" is 10,50. "" empties it. */
export async function typeNumber(input: Locator, digits: string) {
	await input.focus();
	await input.press("ControlOrMeta+a");
	await input.press("Backspace");
	if (digits) await input.pressSequentially(digits);
}

export const dialog = (page: Page, name: string | RegExp) =>
	page.getByRole("dialog", typeof name === "string" ? { exact: true, name } : { name });

/**
 * Opens a modal and leaves it by each of its buttons, by Esc and by the back button of the browser. It must always
 * close, take its address with it and leave the screen where it was.
 */
export async function closesEveryWay(
	page: Page,
	title: string | RegExp,
	open: () => Promise<void>,
	buttons: string[],
) {
	const modal = dialog(page, title);
	const before = page.url();
	const ways = [
		...buttons.map(name => () => modal.getByRole("button", { exact: true, name }).click()),
		// For an instant after opening, before the dialog listens to the keyboard, Esc does nothing: press it again.
		() =>
			expect(async () => {
				if (await modal.isVisible()) await page.keyboard.press("Escape");
				await expect(modal).toBeHidden({ timeout: 1000 });
			}).toPass({ timeout: 5000 }),
		() => page.goBack(),
	];
	for (const leave of ways) {
		await open();
		await expect(modal).toBeVisible();
		expect(page.url()).toContain("modal=");
		await leave();
		await expect(modal).toBeHidden();
		await expect(page).toHaveURL(before);
	}
}

/** Dismisses the alert dialog of a failed action, which must show this text. */
export async function dismissAlert(page: Page, text: string) {
	const alert = page.getByRole("dialog").filter({ hasText: text });
	await expect(alert).toBeVisible();
	await alert.getByRole("button", { name: "OK" }).click();
	await expect(alert).toBeHidden();
}

/** Answers the orders screen, where some roles land, with nothing. It is proven by its own spec. */
export function stubOrders(app: App) {
	app.api.override("GET /orders", () => []);
}
