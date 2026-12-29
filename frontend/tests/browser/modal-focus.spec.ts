import { expect, openApp, test } from "./support/app";

test("opening a modal moves the focus into it, and the keyboard stays there", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto("/admin/coupons");
	await page
		.getByRole("row", { name: /BEMVINDO10/ })
		.getByRole("button", { name: "Editar" })
		.press("Enter");
	const modal = page.getByRole("dialog", { name: "Editar" });
	await expect(modal).toBeVisible();
	const focusInside = () => modal.evaluate(element => element.contains(document.activeElement));
	await expect.poll(focusInside).toBe(true);
	for (let step = 0; step < 15; step++) {
		await page.keyboard.press("Tab");
		expect(await focusInside()).toBe(true);
	}
	await page.keyboard.press("Escape");
	await expect(modal).toBeHidden();
});
