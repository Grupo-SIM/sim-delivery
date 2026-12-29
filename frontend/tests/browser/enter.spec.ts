import { expect, openApp, test } from "./support/app";
import { toast } from "./support/management";

/** Fields hand over what was typed with a small delay; Enter must not send the previous value. */
test("inviting with Enter sends the email just typed", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto("/admin/staff");
	const form = page
		.locator("form")
		.filter({ has: page.getByRole("button", { name: "Convidar funcionário" }) });
	const email = form.getByRole("textbox", { exact: true, name: "E-mail" });
	await form.getByLabel("Nome").fill("Outra Ana");
	await email.fill("ana@equipe.test");
	await expect(form.getByRole("button", { name: "Convidar funcionário" })).toBeEnabled();
	await email.press("Enter");
	await expect(form.getByText("Este e-mail já está em uso.")).toBeVisible();
	await email.fill("outra@equipe.test");
	await email.press("Enter");
	await expect(page.getByRole("row", { name: /Outra Ana/ })).toContainText("outra@equipe.test");
	await expect(email).toHaveValue("");
});

test("renaming a company with Enter saves the name just typed", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	await app.goto("/admin/platform/companies");
	await page
		.getByRole("row", { name: /Sucos Brisa/ })
		.getByRole("button", { name: "Editar" })
		.press("Enter");
	const name = page.getByRole("dialog").getByLabel("Nome");
	await name.fill("Sucos Maré");
	await name.press("Enter");
	await toast(page, "Empresa atualizada com sucesso.");
	await expect(page.getByRole("row", { name: /Sucos Maré/ })).toBeVisible();
});
