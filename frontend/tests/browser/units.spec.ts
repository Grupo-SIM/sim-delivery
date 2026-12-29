import type { Locator, Page } from "@playwright/test";
import branding, { disconnectedWhatsApp } from "./support/api/domains/branding";
import units from "./support/api/domains/units";
import { expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import {
	choose,
	closesEveryWay,
	dismissAlert,
	loadsAndFails,
	press,
	silencePanelHome,
	toast,
} from "./support/management";

covers({ screens: ["/admin/units"] });

const path = "/admin/units";
const row = (page: Page, name: string) => page.getByRole("row", { name: new RegExp(name) });
const action = (page: Page, name: string, unit = "Aurora Centro") =>
	row(page, unit).getByRole("button", { exact: true, name });
const dialog = (page: Page, name: string) => page.getByRole("dialog", { exact: true, name });

const cep = {
	addressLine: "Rua do Sol",
	city: "Olinda",
	complement: "",
	latitude: -8.01,
	longitude: -34.85,
	neighborhood: "Carmo",
	state: "PE",
	zipCode: "53120000",
};

test("units show contact, city and whether they are open, incomplete or disabled", async ({ page }) => {
	const app = await openApp(page, { role: "owner", units: ["centro", "praia", "norte"] });
	const state = app.api.state(units);
	Object.assign(state.units[0]!, { phone: "81999990000" });
	Object.assign(state.units[1]!, { city: "Olinda", incomplete: true, isOpenNow: false });
	Object.assign(state.units[2]!, { active: false });
	await app.goto(path);
	await expect(row(page, "Aurora Centro")).toContainText("81999990000");
	await expect(row(page, "Aurora Centro")).toContainText("Aberto");
	await expect(row(page, "Aurora Praia")).toContainText("Incompleta");
	await expect(row(page, "Aurora Praia")).toContainText("Fechado");
	await expect(row(page, "Aurora Norte")).not.toContainText("Aberto");
	await expect(action(page, "Reativar", "Aurora Norte")).toBeVisible();

	await page.getByLabel("Buscar unidades").fill("olinda");
	await expect(row(page, "Aurora Centro")).toBeHidden();
	await expect(row(page, "Aurora Praia")).toBeVisible();
	await page.getByLabel("Buscar unidades").fill("lisboa");
	await expect(page.getByText("Nenhuma unidade ainda.")).toBeVisible();
});

test("the failure of the API is shown", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await loadsAndFails(app, { error: "Não foi possível carregar as unidades.", key: "GET /units", path });
});

test("a unit is created with the address of its ZIP code", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.override("GET /cep/{cep}", () => cep);
	await app.goto(path);
	const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Adicionar unidade" }) });
	const create = form.getByRole("button", { name: "Adicionar unidade" });
	await expect(create).toBeDisabled();
	await form.getByLabel("Nome").fill("Aurora Olinda");
	await form.getByLabel("Telefone").fill("81988887777");
	app.api.fail("GET /cep/{cep}", 404, { times: 1 });
	await form.getByLabel("CEP").fill("53120001");
	await expect(form.getByText("CEP não encontrado.")).toBeVisible();
	await form.getByLabel("CEP").fill("53120000");
	await expect(form.getByLabel("Logradouro")).toHaveValue("Rua do Sol");
	await expect(form.getByText("CEP não encontrado.")).toBeHidden();
	await form.getByLabel("Número").fill("7");
	app.api.fail("POST /units", 500, { times: 1 });
	await press(create);
	await expect(form.getByText("Não foi possível criar a unidade.")).toBeVisible();
	await expect(form.getByLabel("Número")).toHaveValue("7");
	await press(create);
	await expect(row(page, "Aurora Olinda")).toContainText("Olinda");
	await expect(form.getByLabel("Nome")).toHaveValue("");
	expect(app.api.callsTo("POST /units").at(-1)!.body).toEqual({
		addressLine: "Rua do Sol",
		city: "Olinda",
		complement: "",
		name: "Aurora Olinda",
		neighborhood: "Carmo",
		number: "7",
		phone: "81988887777",
		reference: "",
		state: "PE",
		zipCode: "53120000",
	});
});

test("a unit is turned off and on, and the message says which", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(path);
	const recover = app.api.fail("PATCH /units/{unitId}", 500);
	await press(action(page, "Desativar"));
	await dismissAlert(page, "Não foi possível atualizar o status da unidade.");
	recover();
	await press(action(page, "Desativar"));
	await toast(page, "Unidade desativada.");
	await expect(row(page, "Aurora Centro")).not.toContainText("Aberto");
	await press(action(page, "Reativar"));
	await toast(page, "Unidade reativada.");
	await expect(row(page, "Aurora Centro")).toContainText("Aberto");
});

test("the settings of a unit are changed and kept", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.state(branding).branding.loyaltyEnabled = true;
	app.api.override("GET /cep/{cep}", () => cep);
	await app.goto(path);
	const title = "Configurações da unidade";
	const editor = dialog(page, title);
	await closesEveryWay(page, { cancel: "Cancelar", open: action(page, "Configurar"), title });

	await action(page, "Configurar").press("Enter");
	const save = editor.getByRole("button", { name: "Salvar configurações" });
	const name = editor.getByRole("textbox", { exact: true, name: "Nome" });
	await name.fill("");
	await expect(save).toBeDisabled();
	await name.fill("Aurora Matriz");
	await editor.getByLabel("Habilitar cashback e pontos nesta unidade").press("Space");
	await editor.getByLabel("Cashback", { exact: true }).fill("5,00");
	await choose(editor.getByLabel("Disponibilidade"), "Forçar fechado");
	await choose(editor.getByLabel("Fuso horário da unidade"), "Acre (UTC-5)");
	await editor.getByLabel("CPF ou CNPJ da unidade").fill("11222333000181");
	await editor.getByLabel("WhatsApp").fill("81977776666");
	await editor.getByLabel("Instagram").fill("https://instagram.com/aurora");
	await editor.getByRole("button", { name: /Endereço da unidade/ }).press("Enter");
	await editor.getByLabel("CEP").fill("53120000");
	await expect(editor.getByLabel("Logradouro")).toHaveValue("Rua do Sol");

	const recover = app.api.fail("PATCH /units/{unitId}", 500);
	await press(save);
	await dismissAlert(page, "Não foi possível salvar as configurações.");
	await expect(name).toHaveValue("Aurora Matriz");
	recover();
	await press(save);
	await expect(editor).toBeHidden();
	await expect(row(page, "Aurora Matriz")).toContainText("Fechado");
	await expect(row(page, "Aurora Matriz")).toContainText("Olinda");
	expect(app.api.state(units).units[0]).toMatchObject({
		addressLine: "Rua do Sol",
		cashbackPercent: 5,
		cnpj: "11222333000181",
		instagramUrl: "https://instagram.com/aurora",
		isOpenManual: false,
		latitude: -8.01,
		loyaltyEnabled: true,
		name: "Aurora Matriz",
		timeZone: "America/Rio_Branco",
		whatsApp: "81977776666",
	});

	await action(page, "Configurar", "Aurora Matriz").press("Enter");
	await expect(editor.getByLabel("Fuso horário da unidade")).toContainText("Acre (UTC-5)");
	await expect(editor.getByLabel("Cashback", { exact: true })).toHaveValue("5,00 %");
});

test("loyalty waits for the company, and the Meta token is stored and removed", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(path);
	await action(page, "Configurar").press("Enter");
	const editor = dialog(page, "Configurações da unidade");
	await expect(editor.getByLabel("Habilitar cashback e pontos nesta unidade")).toBeDisabled();
	await expect(editor.getByText("Ative primeiro em Configurações da empresa.")).toBeVisible();

	const tracking = editor.getByRole("button", { name: /Rastreamento Meta/ });
	await expect(tracking).toContainText("Herdando da empresa");
	await tracking.press("Enter");
	await expect(editor.getByRole("status")).toHaveText("Token não configurado");
	const save = editor.getByRole("button", { name: "Salvar token" });
	await expect(save).toBeDisabled();
	await editor.getByLabel("Token da API de Conversões da Meta").fill("segredo-da-meta");
	app.api.fail("PATCH /units/{unitId}", 500, { times: 1 });
	await press(save);
	await toast(page, "Não foi possível atualizar o token da Meta.");
	await expect(editor.getByLabel("Token da API de Conversões da Meta")).toHaveValue("segredo-da-meta");
	await press(save);
	await toast(page, "Token da Meta salvo.");
	await expect(editor.getByRole("status")).toHaveText("Token configurado (••••••••)");
	await expect(editor.getByLabel("Token da API de Conversões da Meta")).toHaveValue("");
	await press(editor.getByRole("button", { name: "Remover token" }));
	await press(editor.getByRole("button", { name: "Confirmar remoção" }));
	await toast(page, "Token da Meta removido.");
	await expect(editor.getByRole("status")).toHaveText("Token não configurado");
});

test("the image and the banners of a unit are uploaded, linked and removed", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(path);
	await action(page, "Configurar").press("Enter");
	const editor = dialog(page, "Configurações da unidade");
	const image = { buffer: Buffer.from("png"), mimeType: "image/png", name: "loja.png" };
	const upload = async (button: Locator) => {
		const chooser = page.waitForEvent("filechooser");
		await button.click();
		await (await chooser).setFiles(image);
	};
	app.api.fail("POST /media/{asset}", 500, { times: 1 });
	await upload(editor.getByRole("button", { name: "Enviar imagem" }));
	await dismissAlert(page, "Não foi possível enviar a imagem da unidade.");
	await upload(editor.getByRole("button", { name: "Enviar imagem" }));
	await expect(editor.getByText("Prévia da imagem")).toHaveCount(1);
	const addBanner = editor.getByRole("button", { name: "Adicionar outro banner" });
	await expect(addBanner).toBeDisabled();
	await upload(editor.getByRole("button", { name: "Enviar banner" }));
	await editor.getByLabel("Link do banner (opcional)").fill("https://aurora.test/?product=bolo");
	await press(addBanner);
	await expect(editor.getByText("Banner 2")).toBeVisible();
	await press(editor.getByRole("button", { name: "Salvar configurações" }));
	await expect(editor).toBeHidden();
	const [unit] = app.api.state(units).units;
	expect(unit!.imageUrl).toMatch(/\/media\/.+\.png$/);
	expect(unit!.bannerUrls).toEqual([expect.stringMatching(/\/media\/.+\.png$/)]);
	expect(unit!.bannerLinks).toEqual(["https://aurora.test/?product=bolo"]);

	await action(page, "Configurar").press("Enter");
	await editor.getByRole("button", { name: "Remover imagem" }).first().click();
	await expect(editor.getByText("Prévia da imagem")).toHaveCount(1);
	await press(editor.getByRole("button", { name: "Salvar configurações" }));
	await expect(editor).toBeHidden();
	expect(app.api.state(units).units[0]!.imageUrl).toBeNull();
});

test("the weekly schedule is edited and refuses impossible times", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.state(units).hours[app.unitId()] = [
		{ closed: false, closesAt: "22:00", id: "mon", opensAt: "08:00", unitId: app.unitId(), weekday: 1 },
	];
	await app.goto(path);
	const title = "Horários semanais";
	const editor = dialog(page, title);
	await closesEveryWay(page, { cancel: "Cancelar", open: action(page, "Horários"), title });

	await action(page, "Horários").press("Enter");
	await expect(editor.getByLabel("Segunda-feira — Abertura")).toHaveValue("08:00");
	await expect(editor.getByLabel("Domingo — Fechado")).toBeChecked();
	await expect(editor.getByLabel("Domingo — Abertura")).toBeDisabled();
	await editor.getByLabel("Domingo — Fechado").press("Space");
	await editor.getByLabel("Domingo — Abertura").pressSequentially("2510");
	await expect(editor.getByLabel("Domingo — Abertura")).toHaveValue("21:0_");
	// Typed over a selection, as a person does: a masked field misreads a value replaced at once.
	await editor.getByLabel("Domingo — Abertura").press("ControlOrMeta+A");
	await editor.getByLabel("Domingo — Abertura").pressSequentially("1000");
	await expect(editor.getByLabel("Domingo — Abertura")).toHaveValue("10:00");
	await editor.getByLabel("Domingo — Fechamento").fill("14:30");
	const save = editor.getByRole("button", { name: "Salvar horários" });
	const recover = app.api.fail("PUT /units/{unitId}/hours", 500);
	await press(save);
	await dismissAlert(page, "Não foi possível salvar os horários.");
	await expect(editor.getByLabel("Domingo — Fechamento")).toHaveValue("14:30");
	recover();
	await press(save);
	await expect(editor).toBeHidden();
	const [sunday, monday, tuesday] = app.api.state(units).hours[app.unitId()]!;
	expect(sunday).toMatchObject({ closed: false, closesAt: "14:30", opensAt: "10:00", weekday: 0 });
	expect(monday).toMatchObject({ closed: false, closesAt: "22:00", opensAt: "08:00" });
	expect(tuesday).toMatchObject({ closed: true, closesAt: null, opensAt: null });
});

test("a WhatsApp is connected by QR code and disconnected", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const state = app.api.state(units);
	state.whatsApp[app.unitId()] = disconnectedWhatsApp() as (typeof state.whatsApp)[string];
	await app.goto(path);
	const title = "WhatsApp — Aurora Centro";
	const editor = dialog(page, title);
	await closesEveryWay(page, { cancel: "Fechar", open: action(page, "WhatsApp"), title });

	await action(page, "WhatsApp").press("Enter");
	await expect(editor.getByText("Desconectado")).toBeVisible();
	const recover = app.api.fail("POST /units/{unitId}/whatsapp/session", 502);
	await press(editor.getByRole("button", { name: "Conectar WhatsApp" }));
	await dismissAlert(page, "Não foi possível iniciar a sessão do WhatsApp.");
	recover();
	await press(editor.getByRole("button", { name: "Conectar WhatsApp" }));
	await toast(page, "Sessão do WhatsApp iniciada.");
	await expect(editor.getByAltText("QR Code para conectar o WhatsApp")).toBeVisible();

	Object.assign(state.whatsApp[app.unitId()]!, { connectedPhone: "5581955554444", status: "WORKING" });
	await expect(editor.getByText("Conectado", { exact: true })).toBeVisible();
	await expect(editor.getByText("5581955554444")).toBeVisible();
	await expect(editor.getByAltText("QR Code para conectar o WhatsApp")).toBeHidden();
	await press(editor.getByRole("button", { name: "Desconectar aparelho" }));
	await toast(page, "WhatsApp desconectado.");
	await expect(editor.getByText("Desconectado")).toBeVisible();
});

test("a unit without any working WhatsApp is flagged", async ({ page }) => {
	const app = await openApp(page, { role: "owner", units: ["centro", "praia"] });
	app.api.state(branding).whatsApp = disconnectedWhatsApp();
	const state = app.api.state(units);
	state.whatsApp[app.unitId("praia")] = disconnectedWhatsApp() as (typeof state.whatsApp)[string];
	await app.goto(path);
	const flag = /não conectado e a empresa também não/;
	await expect(row(page, "Aurora Praia").getByLabel(flag)).toBeVisible();
	await expect(row(page, "Aurora Centro").getByLabel(flag)).toBeHidden();
});

test("a manager manages only the assigned units and creates none", async ({ page }) => {
	const app = await openApp(page, { assignedUnits: ["praia"], role: "manager", units: ["centro", "praia"] });
	await app.goto(path);
	await expect(row(page, "Aurora Praia")).toBeVisible();
	await expect(row(page, "Aurora Centro")).toBeHidden();
	await expect(page.getByRole("button", { name: "Adicionar unidade" })).toBeHidden();
	await action(page, "Configurar", "Aurora Praia").press("Enter");
	const editor = dialog(page, "Configurações da unidade");
	await editor.getByLabel("Telefone para chamadas").fill("81933332222");
	await press(editor.getByRole("button", { name: "Salvar configurações" }));
	await expect(row(page, "Aurora Praia")).toContainText("81933332222");
	await expect(action(page, "WhatsApp", "Aurora Praia")).toBeVisible();
});

test("without units the screen says so", async ({ page }) => {
	const app = await openApp(page, { role: "owner", units: [] });
	await app.goto(path);
	await expect(page.getByText("Nenhuma unidade ainda.")).toBeVisible();
});

test("attendants are sent to the orders", async ({ page }) => {
	const app = await openApp(page, { role: "attendant" });
	silencePanelHome(app);
	await app.goto(path);
	await expect(page).toHaveURL(/\/admin\/orders/);
});
