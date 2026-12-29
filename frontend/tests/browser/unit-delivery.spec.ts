import type { Page } from "@playwright/test";
import neighborhoods, { makeNeighborhood } from "./support/api/domains/neighborhoods";
import units from "./support/api/domains/units";
import { type App, expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import { choose, closesEveryWay, confirmTwice, dismissAlert, press, toast } from "./support/management";

covers({ modals: ["NeighborhoodCatalogModal", "NeighborhoodFormModal"] });

const title = "Entrega e taxas";
const editor = (page: Page) => page.getByRole("dialog", { exact: true, name: title });
const catalog = (page: Page) => page.getByRole("dialog", { exact: true, name: "Bairros" });
const open = (page: Page) =>
	page.getByRole("row", { name: /Aurora Centro/ }).getByRole("button", { exact: true, name: "Entrega" });

async function openEditor(page: Page): Promise<App> {
	const app = await openApp(page, { role: "owner" });
	await app.goto("/admin/units");
	await open(page).press("Enter");
	await expect(editor(page).getByLabel("Taxa de entrega")).toHaveValue("R$ 5,00");
	return app;
}

async function openNeighborhoods(page: Page) {
	const app = await openEditor(page);
	await editor(page).getByRole("button", { name: "Por bairro" }).press("Enter");
	return app;
}

test("radius bands are added, refused when repeated, and saved in order", async ({ page }) => {
	const app = await openEditor(page);
	await press(editor(page).getByRole("button", { exact: true, name: "Cancelar" }));
	await closesEveryWay(page, { cancel: "Cancelar", open: open(page), title });
	await open(page).press("Enter");

	const add = editor(page).getByRole("button", { name: "Adicionar faixa" });
	await add.press("Enter");
	await add.press("Enter");
	const radius = editor(page).getByLabel("Raio", { exact: true });
	const fee = editor(page).getByLabel("Taxa", { exact: true });
	await radius.nth(0).fill("6,0");
	await fee.nth(0).fill("900");
	await radius.nth(1).fill("6,0");
	await fee.nth(1).fill("400");
	const save = editor(page).getByRole("button", { name: "Salvar faixas" });
	await press(save);
	await dismissAlert(page, "Não foi possível salvar as faixas de entrega.");
	await expect(fee.nth(1)).toHaveValue("R$ 4,00");
	await radius.nth(1).fill("2,5");
	await press(save);
	await toast(page, "Entrega salva.");
	await expect(editor(page)).toBeHidden();
	expect(
		app.api.state(units).deliveryZones[app.unitId()]!.map(({ fee: cents, radiusKm }) => [radiusKm, cents]),
	).toEqual([
		[2.5, 400],
		[6, 900],
	]);

	await open(page).press("Enter");
	await expect(radius.nth(0)).toHaveValue("2,5 km");
	await editor(page).getByRole("button", { name: "Remover" }).first().press("Enter");
	await expect(radius).toHaveCount(1);
	await press(save);
	await expect(editor(page)).toBeHidden();
	expect(app.api.state(units).deliveryZones[app.unitId()]).toHaveLength(1);
});

test("methods, flat fee and default time of the unit are changed", async ({ page }) => {
	const app = await openEditor(page);
	await editor(page).getByLabel("Retirada").press("Space");
	await editor(page).getByLabel("Taxa de entrega").fill("750");
	await editor(page)
		.getByLabel(/Usar essa taxa fixa/)
		.press("Space");
	await editor(page).getByLabel("Tempo mín.").fill("25");
	await editor(page).getByLabel("Tempo máx.").fill("55");
	await press(editor(page).getByRole("button", { name: "Salvar faixas" }));
	await expect(editor(page)).toBeHidden();
	expect(app.api.state(units).units[0]).toMatchObject({
		deliveryEtaMaxMinutes: 55,
		deliveryEtaMinMinutes: 25,
		deliveryFee: 750,
		deliveryFeeFallbackEnabled: false,
		deliveryMethods: ["delivery"],
		neighborhoodDeliveryEnabled: false,
	});
});

test("neighborhoods get their own fee or are not served", async ({ page }) => {
	const app = await openNeighborhoods(page);
	app.api
		.state(neighborhoods)
		.neighborhoods.push(makeNeighborhood({ city: "Natal", id: "far", name: "Ponta" }));
	const modal = editor(page);
	await modal.getByRole("button", { exact: true, name: "Adicionar bairro" }).press("Enter");
	await choose(modal.getByRole("button", { exact: true, name: "Bairro" }), "Graças");
	await modal.getByLabel("Taxa", { exact: true }).fill("350");
	await modal.getByRole("button", { exact: true, name: "Adicionar bairro não atendido" }).press("Enter");
	await expect(page.getByRole("option")).toHaveText(["Boa Vista"]);
	await page.getByRole("option", { name: "Boa Vista" }).click();
	await expect(modal.getByRole("button", { name: "Voltar a atender Boa Vista" })).toBeVisible();
	await press(modal.getByRole("button", { name: "Salvar faixas" }));
	await toast(page, "Entrega salva.");
	const saved = app.api.state(units);
	expect(saved.units[0]!.neighborhoodDeliveryEnabled).toBe(true);
	expect(
		saved.neighborhoods[app.unitId()]!.map(({ excluded, fee, neighborhoodId }) => ({
			excluded,
			fee,
			neighborhoodId,
		})),
	).toEqual([
		{ excluded: false, fee: 350, neighborhoodId: "gracas" },
		{ excluded: true, fee: 0, neighborhoodId: "boa-vista" },
	]);

	await open(page).press("Enter");
	await modal.getByRole("button", { name: "Voltar a atender Boa Vista" }).press("Enter");
	await expect(modal.getByText("Boa Vista")).toBeHidden();
});

test("a neighborhood enters the catalog with the ZIP code suggested by its name", async ({ page }) => {
	const app = await openNeighborhoods(page);
	app.api.state(neighborhoods).zipCodes = { Derby: "52010000" };
	app.api.override("GET /cep/{cep}", () => ({
		addressLine: "",
		city: "Recife",
		complement: "",
		latitude: null,
		longitude: null,
		neighborhood: "Derby",
		state: "PE",
		zipCode: "52010000",
	}));
	const manage = editor(page).getByRole("button", { name: "Gerenciar bairros" });
	await closesEveryWay(page, { cancel: "Fechar", open: manage, title: "Bairros" });
	await manage.press("Enter");
	await expect(catalog(page).getByText("CEPs 52011-000 a 52011-999")).toBeVisible();
	const add = catalog(page).getByRole("button", { name: "Adicionar bairro" });
	const form = page.getByRole("dialog", { exact: true, name: "Novo bairro" });
	await add.press("Enter");
	const save = form.getByRole("button", { name: "Salvar" });
	await expect(save).toBeDisabled();
	await form.getByLabel("Nome do bairro").fill("Derby");
	await form.getByLabel("Nome do bairro").press("Tab");
	await expect(form.getByLabel("CEP inicial")).toHaveValue("52010-000");
	await expect(form.getByLabel("CEP final")).toHaveValue("52010-000");
	await form.getByLabel("CEP final").fill("52009999");
	await expect(form.getByText("Informe os dois CEPs, com o inicial menor ou igual ao final.")).toBeVisible();
	await expect(save).toBeDisabled();
	await form.getByLabel("CEP final").fill("52010999");
	const recover = app.api.fail("POST /neighborhoods", 500);
	await press(save);
	await dismissAlert(page, "Não foi possível salvar o bairro.");
	await expect(form.getByLabel("Nome do bairro")).toHaveValue("Derby");
	recover();
	await press(save);
	await toast(page, "Bairro salvo.");
	await expect(form).toBeHidden();
	await expect(catalog(page).getByRole("listitem").filter({ hasText: "Derby" })).toContainText(
		"CEPs 52010-000 a 52010-999",
	);
	expect(app.api.callsTo("POST /neighborhoods").at(-1)!.body).toEqual({
		city: "Recife",
		name: "Derby",
		state: "PE",
		zipCodeEnd: "52010999",
		zipCodeStart: "52010000",
	});
});

test("a neighborhood is renamed, and closing its form any way discards", async ({ page }) => {
	const app = await openNeighborhoods(page);
	await editor(page).getByRole("button", { name: "Gerenciar bairros" }).press("Enter");
	const item = (name: string) => catalog(page).getByRole("listitem").filter({ hasText: name });
	const form = page.getByRole("dialog", { exact: true, name: "Editar bairro" });
	const edit = item("Boa Vista").getByRole("button", { name: "Editar bairro" });
	for (const close of [
		() => form.getByRole("button", { name: "Descartar" }).press("Enter"),
		() => page.keyboard.press("Escape"),
		() => page.goBack(),
	]) {
		await edit.press("Enter");
		await expect(form).toBeVisible();
		await expect.poll(() => form.evaluate(element => element.contains(document.activeElement))).toBe(true);
		await close();
		await expect(form).toBeHidden();
		await expect(catalog(page)).toBeVisible();
	}
	await edit.press("Enter");
	await form.getByLabel("Nome do bairro").fill("Graças");
	await press(form.getByRole("button", { name: "Salvar" }));
	await dismissAlert(page, "Ele pode estar em uso por outra empresa.");
	await form.getByLabel("Nome do bairro").fill("Boa Vista Norte");
	await press(form.getByRole("button", { name: "Salvar" }));
	await expect(form).toBeHidden();
	await expect(item("Boa Vista Norte")).toBeVisible();
	expect(app.api.callsTo("PATCH /neighborhoods/{neighborhoodId}")).toHaveLength(2);
});

test("a neighborhood leaves the catalog only after confirming", async ({ page }) => {
	const app = await openNeighborhoods(page);
	await editor(page).getByRole("button", { name: "Gerenciar bairros" }).press("Enter");
	const item = catalog(page).getByRole("listitem").filter({ hasText: "Graças" });
	const recover = app.api.fail("DELETE /neighborhoods/{neighborhoodId}", 409);
	await confirmTwice(item, "Excluir bairro", "Confirmar exclusão");
	await dismissAlert(page, "Não foi possível excluir o bairro. Ele pode estar em uso por outra empresa.");
	await expect(item).toBeVisible();
	recover();
	await confirmTwice(item, "Excluir bairro", "Confirmar exclusão");
	await toast(page, "Bairro excluído.");
	await expect(item).toBeHidden();
	await confirmTwice(
		catalog(page).getByRole("listitem").filter({ hasText: "Boa Vista" }),
		"Excluir bairro",
		"Confirmar exclusão",
	);
	await expect(catalog(page).getByText("Nenhum bairro cadastrado.")).toBeVisible();
});
