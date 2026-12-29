import { expect, openApp, test } from "./support/app";

/** Popups are drawn outside the modal that opens them, and still have to be usable with the keyboard. */
test("the search of a selector works inside a modal", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto("/admin/units");
	await page.getByRole("button", { exact: true, name: "Entrega" }).click();
	const modal = page.getByRole("dialog", { name: "Entrega e taxas" });
	await modal.getByRole("button", { name: "Por bairro" }).click();
	await modal.getByRole("button", { exact: true, name: "Adicionar bairro" }).click();
	const selector = modal.getByRole("button", { exact: true, name: "Bairro" });
	await selector.click();
	await expect(page.getByRole("option")).toHaveCount(2);
	await expect(page.getByPlaceholder("Buscar bairro")).toBeFocused();
	await page.keyboard.type("gra");
	await expect(page.getByRole("option")).toHaveText(["Graças"]);
	await page.getByRole("option").press("Enter");
	await expect(selector).toContainText("Graças");
	await expect(selector).toBeFocused();
	const fee = modal.getByLabel("Taxa", { exact: true });
	await selector.click();
	await fee.click();
	await expect(page.getByRole("option")).toHaveCount(0);
	await expect(fee).toBeFocused();
});

test("the time of a date is typed inside a modal", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto("/admin/coupons");
	await page
		.getByRole("row", { name: /BEMVINDO10/ })
		.getByRole("button", { name: "Editar" })
		.click();
	const modal = page.getByRole("dialog", { name: "Editar" });
	await modal.getByLabel("Validade", { exact: true }).fill("24/12/2027 20:30");
	await modal.getByRole("button", { name: "Selecionar data e hora" }).click();
	await page.getByLabel("Hora", { exact: true }).click();
	await page.keyboard.press("ControlOrMeta+A");
	await page.keyboard.type("0915");
	await expect(modal.getByLabel("Validade", { exact: true })).toHaveValue("24/12/2027 09:15");
	await expect(modal).toBeVisible();
});
