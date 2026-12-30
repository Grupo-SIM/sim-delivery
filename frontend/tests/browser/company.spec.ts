import type { Locator, Page } from "@playwright/test";
import branding, { disconnectedWhatsApp } from "./support/api/domains/branding";
import media, { makeGalleryItem } from "./support/api/domains/media";
import { type App, expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import { choose, closesEveryWay, dismissAlert, press, silencePanelHome, toast } from "./support/management";

covers({
	modals: ["MediaGalleryModal", "NotificationTemplateModal", "ThemePaletteModal"],
	screens: ["/admin/company"],
});

const path = "/admin/company";
const saved = "Configurações da empresa atualizadas.";
const dialog = (page: Page, name: string) => page.getByRole("dialog", { exact: true, name });

/** Opens the screen with one of its sections expanded. */
async function openSection(page: Page, name: string, prepare: (app: App) => void = () => undefined) {
	const app = await openApp(page, { role: "owner" });
	prepare(app);
	await app.goto(path);
	const toggle = page.locator("section > button").filter({ hasText: name });
	await toggle.press("Enter");
	return { app, section: toggle.locator("..") };
}

const upload = async (
	page: Page,
	button: Locator,
	file: { mimeType: string; name: string },
	text = "file",
) => {
	const chooser = page.waitForEvent("filechooser");
	await button.click();
	await (await chooser).setFiles({ ...file, buffer: Buffer.from(text) });
};
const png = { mimeType: "image/png", name: "logo.png" };

test("the sections summarize what is configured, and opening the screen saves nothing", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	Object.assign(app.api.state(branding).branding, {
		footerText: "Feito com carinho",
		ga4Id: "G-1",
		legalName: "Aurora Ltda.",
		loyaltyEnabled: true,
	});
	app.api.state(branding).branding.cnpj = "11222333000181";
	await app.goto(path);
	for (const [title, summary] of [
		["Privacidade e dados da empresa", "Aurora Ltda."],
		["Tema e cores", "Tema claro padrão · usuário pode trocar"],
		["Cashback e pontos", "ativados"],
		["Logotipo e imagens", "Logotipo"],
		["Tipografia", "Lora"],
		["Rodapé da loja", "Feito com carinho"],
		["Rastreamento de marketing", "GA4"],
	])
		await expect(page.getByRole("button", { name: new RegExp(`${title} ?${summary}`) })).toBeVisible();
	await page.waitForTimeout(1000);
	expect(app.api.callsTo("PUT /branding")).toHaveLength(0);
});

// Every page reads the brand before the first paint, so this screen has no loading state of its own to see.
test("shows the failure of the API instead of an empty form", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.fail("GET /branding", 500);
	app.expectProblem(/Could not discover the company of this domain/);
	await app.goto(path);
	await expect(page.getByText("Não foi possível carregar as configurações da empresa.")).toBeVisible({
		timeout: 25_000,
	});
	await expect(page.getByText("Privacidade e dados da empresa")).toBeHidden();
	expect(app.api.callsTo("PUT /branding")).toHaveLength(0);
});

test("the privacy data is saved by itself, and a missing CNPJ is explained", async ({ page }) => {
	const { app, section } = await openSection(page, "Privacidade e dados da empresa");
	await expect(section.getByRole("status")).toContainText("CNPJ não cadastrado.");
	await section.getByLabel("Razão social").fill("Aurora Pães Ltda.");
	await section.getByLabel("Telefone de contato para privacidade").fill("81999998888");
	await toast(page, saved);
	expect(app.api.state(branding).branding).toMatchObject({
		legalName: "Aurora Pães Ltda.",
		privacyContactPhone: "81999998888",
	});
	await page.reload();
	await page.locator("section > button").filter({ hasText: "Privacidade" }).press("Enter");
	await expect(section.getByLabel("Razão social")).toHaveValue("Aurora Pães Ltda.");
});

test("a failed save keeps what was typed, and the next change saves everything", async ({ page }) => {
	const { app, section } = await openSection(page, "Textos da página inicial");
	const recover = app.api.fail("PUT /branding", 400);
	await section.getByLabel("Texto de abertura").fill("Bem-vindo");
	await toast(page, "Não foi possível salvar as configurações da empresa.");
	await expect(section.getByLabel("Texto de abertura")).toHaveValue("Bem-vindo");
	recover();
	await section.getByLabel("Título da página inicial").fill("Pão quente agora");
	await toast(page, saved);
	expect(app.api.state(branding).branding).toMatchObject({
		welcomeEyebrow: "Bem-vindo",
		welcomeTitle: "Pão",
		welcomeTitleAccent: "quente agora",
	});
});

test("the footer is filled in, and its text can be emptied again", async ({ page }) => {
	const { app, section } = await openSection(page, "Rodapé da loja", ({ api }) => {
		Object.assign(api.state(branding).branding, {
			footerText: "Texto antigo",
			footerWhatsApp: "5581900000000",
		});
	});
	await section.getByLabel("Formas de pagamento").fill("Pix, Crédito,, ");
	await section.getByLabel("URL do Instagram").fill("https://instagram.com/aurora");
	await section.getByLabel("WhatsApp de atendimento").fill("");
	await section.getByLabel("Texto do rodapé").fill("");
	await expect
		.poll(() => app.api.state(branding).branding, { timeout: 10_000 })
		.toMatchObject({ footerPaymentMethods: ["Pix", "Crédito"], footerText: "", footerWhatsApp: "" });
	await page.reload();
	await page.locator("section > button").filter({ hasText: "Rodapé da loja" }).press("Enter");
	await expect(section.getByLabel("URL do Instagram")).toHaveValue("https://instagram.com/aurora");
	await expect(section.getByLabel("Texto do rodapé")).toHaveValue("");

	await app.goto("/privacidade");
	const footer = page.locator("footer");
	await expect(footer.getByRole("link", { name: "Instagram" })).toBeVisible();
	await expect(footer.getByRole("link", { name: "5581900000000" })).toBeHidden();
});

test("loyalty, theme and fonts are changed", async ({ page }) => {
	const { app, section } = await openSection(page, "Cashback e pontos");
	await section.getByRole("checkbox").press("Space");
	await expect.poll(() => app.api.state(branding).branding.loyaltyEnabled).toBe(true);

	const theme = page.locator("section > button").filter({ hasText: "Tema e cores" });
	await theme.press("Enter");
	await page.getByLabel("Permitir que cada usuário escolha o tema nas configurações.").press("Space");
	await page.getByRole("button", { exact: true, name: "Tema escuro" }).press("Enter");
	await expect(theme).toContainText("Tema escuro padrão · troca desativada");
	await page.locator("section > button").filter({ hasText: "Tipografia" }).press("Enter");
	await choose(page.getByLabel("Fonte do texto", { exact: true }), "Poppins");
	await choose(page.getByLabel("Peso da fonte").first(), "Negrito (700)");
	await choose(page.getByLabel("Tamanho do texto").last(), "125%");
	await expect
		.poll(() => app.api.state(branding).branding, { timeout: 10_000 })
		.toMatchObject({
			allowThemeToggle: false,
			defaultTheme: "dark",
			fontDisplayScale: 125,
			fontFamily: "Poppins",
			fontFamilyWeight: 700,
		});
});

test("the palette is edited in a draft: copied, restored, discarded and saved", async ({ page }) => {
	const { app, section } = await openSection(page, "Tema e cores");
	const title = "Cores do tema";
	const palette = dialog(page, title);
	const open = section.getByRole("button", { name: "Editar paleta de cores" });
	await closesEveryWay(page, { cancel: "Descartar", open, title });

	await open.press("Enter");
	const primary = palette.getByRole("textbox", { exact: true, name: "Marca e ações" });
	await expect(primary).toHaveValue("#7c3aed");
	await primary.fill("#123456");
	await palette.getByRole("button", { name: "Descartar" }).press("Enter");
	await expect(palette).toBeHidden();
	await open.press("Enter");
	await expect(primary).toHaveValue("#7c3aed");

	await primary.fill("#0f766e");
	await primary.press("Tab");
	await palette.getByRole("button", { exact: true, name: "Tema escuro" }).press("Enter");
	await expect(primary).toHaveValue("#7c3aed");
	await palette.getByRole("button", { name: "Copiar Marca e ações do Tema claro" }).press("Enter");
	await toast(page, "Cor copiada de Tema claro.");
	await expect(primary).toHaveValue("#0f766e");
	await palette.getByRole("button", { exact: true, name: "Marca e ações" }).click();
	await page.getByLabel("R", { exact: true }).fill("200");
	await expect(primary).toHaveValue(/^#c8/);
	await primary.fill("#0f766e");

	const recover = app.api.fail("PUT /branding", 400);
	await press(palette.getByRole("button", { name: "Salvar" }));
	await toast(page, "Não foi possível salvar as configurações da empresa.");
	await expect(primary).toHaveValue("#0f766e");
	recover();
	await press(palette.getByRole("button", { name: "Salvar" }));
	await toast(page, "Tema salvo!");
	await expect(palette).toBeHidden();
	const { themeColors } = app.api.state(branding).branding;
	expect([themeColors!.light.primary, themeColors!.dark.primary]).toEqual(["#0f766e", "#0f766e"]);
	expect(themeColors!.light.accent).toBe("#7c3aed");
});

test("a palette file fills both themes, and any other file is refused", async ({ page }) => {
	const { app, section } = await openSection(page, "Tema e cores");
	const button = section.getByRole("button", { name: "Importar imagem da paleta (SVG)" });
	const svg = { mimeType: "image/svg+xml", name: "paleta.svg" };
	await upload(page, button, svg, '<svg xmlns="http://www.w3.org/2000/svg"/>');
	await toast(
		page,
		"Arquivo inválido. Use a imagem SVG baixada no template SIM Delivery, com todas as cores em HEX.",
	);
	const colors = app.api.state(branding).branding.themeColors!;
	const rects = (["light", "dark"] as const).flatMap(mode =>
		Object.entries({ ...colors[mode], accent: mode === "light" ? "#0f766e" : "#1d4ed8" }).map(
			([token, fill]) => `<rect data-theme="${mode}" data-token="${token}" fill="${fill}"/>`,
		),
	);
	await upload(
		page,
		button,
		svg,
		`<svg xmlns="http://www.w3.org/2000/svg" data-sim-delivery-palette="1">${rects.join("")}</svg>`,
	);
	await toast(page, "Paleta importada. Revise as cores e salve para aplicar.");
	await expect
		.poll(() => {
			const { dark, light } = app.api.state(branding).branding.themeColors!;
			return [light.accent, dark.accent];
		})
		.toEqual(["#0f766e", "#1d4ed8"]);
});

test("the logo is uploaded and chosen from the gallery", async ({ page }) => {
	const { app, section } = await openSection(page, "Logotipo e imagens", ({ api }) => {
		api.state(media).gallery = Array.from({ length: 30 }, (_, index) =>
			makeGalleryItem({
				id: `image-${index}`,
				url: `https://cdn.pedidos.aurora.test/media/item-${index}.png`,
				usedBy:
					index === 1 ? [] : [{ context: "Aurora Centro", name: `Produto ${index}`, type: "unitProduct" }],
			}),
		);
	});
	app.api.fail("POST /media/{asset}", 500, { times: 1 });
	await upload(page, section.getByRole("button", { name: "Enviar logotipo" }), png);
	await toast(page, "Não foi possível enviar o arquivo.");
	await upload(page, section.getByRole("button", { name: "Enviar logotipo" }), png);
	await expect.poll(() => app.api.state(branding).branding.logoUrl).toMatch(/\/media\/0{8}-.+\.png$/);
	const uploaded = app.api.state(branding).branding.logoUrl!.split("/").at(-1);

	const open = section.getByRole("button", { name: "Escolher da galeria" }).first();
	const title = "Galeria de imagens";
	const gallery = dialog(page, title);
	await closesEveryWay(page, { cancel: "Fechar", open, title });
	await open.press("Enter");
	const items = gallery.getByRole("button").filter({ has: page.locator("img") });
	await expect(items.nth(1)).toContainText("Sem uso no momento");
	await expect(items).toHaveCount(24);
	await items.last().scrollIntoViewIfNeeded();
	await expect(items).toHaveCount(30);
	await gallery.getByLabel("Buscar imagens").fill("pizza");
	await expect(gallery.getByText("Nenhuma imagem encontrada para essa busca.")).toBeVisible();
	await gallery.getByLabel("Buscar imagens").fill("produto 7");
	await expect(items).toHaveCount(1);
	await items.press("Enter");
	await toast(page, "Imagem selecionada da galeria.");
	await expect(gallery).toBeHidden();
	await expect.poll(() => app.api.state(branding).branding.logoUrl).toContain("item-7.png");
	expect(app.api.state(media).deleted).not.toContain(`logo/${uploaded}`);
});

test("an empty gallery and one that fails say so", async ({ page }) => {
	const { app, section } = await openSection(page, "Logotipo e imagens", ({ api }) => {
		api.state(media).gallery = [];
	});
	const open = section.getByRole("button", { name: "Escolher da galeria" }).first();
	const gallery = dialog(page, "Galeria de imagens");
	await open.press("Enter");
	await expect(gallery.getByText("Nenhuma imagem enviada ainda.")).toBeVisible();
	app.api.fail("GET /media/gallery", 500);
	await gallery.getByLabel("Buscar imagens").fill("bolo");
	await expect(gallery.getByText("Não foi possível carregar a galeria.")).toBeVisible({ timeout: 25_000 });
});

test("the message of an order step is written for WhatsApp and email", async ({ page }) => {
	const { app, section } = await openSection(page, "Notificações do pedido");
	const step = (name: string) => section.getByRole("listitem").filter({ hasText: name });
	const open = step("Pedido cancelado").getByRole("button", { name: "Editar" });
	const title = "Pedido cancelado";
	const modal = dialog(page, title);
	await closesEveryWay(page, { cancel: "Descartar", open, title });

	await open.press("Enter");
	const message = modal.getByLabel("Mensagem");
	await message.fill("*Cancelado*: ");
	await modal.getByRole("button", { name: "Inserir motivo do cancelamento" }).press("Enter");
	await expect(message).toHaveValue("*Cancelado*: {{reason}}");
	await expect(modal.locator("strong", { hasText: "Cancelado" })).toBeVisible();
	await expect(modal.getByText("Produto indisponível.")).toBeVisible();
	await upload(page, modal.getByRole("button", { name: "Adicionar anexo" }), png);
	await toast(page, "Anexo enviado. Salve para publicar.");
	await expect(modal.getByText("1 anexo")).toBeVisible();
	const release = app.api.hold("POST /media/{asset}");
	await upload(page, modal.getByRole("button", { name: "Adicionar anexo" }), {
		mimeType: "application/pdf",
		name: "regras.pdf",
	});
	// Removing one while another is on its way would bring it back.
	await expect(modal.getByRole("button", { name: "Remover logo.png" })).toBeDisabled();
	release();
	await expect(modal.getByText("2 anexos")).toBeVisible();
	await press(modal.getByRole("button", { name: "Remover logo.png" }));
	await expect(modal.getByText("1 anexo")).toBeVisible();
	await modal.getByRole("tab", { name: "E-mail" }).press("Enter");
	await modal.getByLabel("Título", { exact: true }).fill("Pedido {{orderId}} cancelado");
	await press(modal.getByRole("button", { name: "Salvar" }));
	await expect(modal).toBeHidden();
	await toast(page, saved);
	const { orderStatusEmailTemplates: emails, orderStatusWhatsAppTemplates: messages } =
		app.api.state(branding).branding;
	expect(messages!.cancelado).toEqual({
		attachments: [
			{ filename: "regras.pdf", mimeType: "application/pdf", url: expect.stringMatching(/\.pdf$/) },
		],
		message: "*Cancelado*: {{reason}}",
	});
	expect(emails!.cancelado!.title).toBe("Pedido {{orderId}} cancelado");

	await step("Pedido pronto").getByRole("button", { name: "Editar" }).press("Enter");
	await expect(
		dialog(page, "Pedido pronto").getByRole("button", { name: "Inserir motivo do cancelamento" }),
	).toBeHidden();
});

test("the Meta token is stored without being shown, and removed after confirming", async ({ page }) => {
	const { app, section } = await openSection(page, "Rastreamento de marketing");
	await expect(section.getByRole("status")).toHaveText("Token não configurado");
	const token = section.getByLabel("Token da API de Conversões da Meta");
	await token.fill("segredo");
	await press(section.getByRole("button", { name: "Salvar token" }));
	await toast(page, "Token da Meta salvo.");
	await expect(token).toHaveValue("");
	await expect(section.getByRole("status")).toHaveText("Token configurado (••••••••)");
	await press(section.getByRole("button", { name: "Remover token" }));
	expect(app.api.state(branding).hasMetaCapiToken).toBe(true);
	await press(section.getByRole("button", { name: "Confirmar remoção" }));
	await toast(page, "Token da Meta removido.");
	await expect(section.getByRole("status")).toHaveText("Token não configurado");
	await section.getByLabel("ID do Meta Pixel").fill("12345");
	await expect.poll(() => app.api.state(branding).branding.metaPixelId).toBe("12345");
});

test("the WhatsApp of the company is connected and disconnected", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const state = app.api.state(branding);
	state.whatsApp = disconnectedWhatsApp();
	await app.goto(path);
	const title = "WhatsApp global";
	const open = page.getByRole("button", { name: "Configurar WhatsApp global" });
	const modal = dialog(page, title);
	await closesEveryWay(page, { cancel: "Fechar", open, title });
	await open.press("Enter");
	const recover = app.api.fail("POST /branding/whatsapp/session", 502);
	await press(modal.getByRole("button", { name: "Conectar WhatsApp" }));
	await dismissAlert(page, "Não foi possível iniciar a sessão do WhatsApp.");
	recover();
	await press(modal.getByRole("button", { name: "Conectar WhatsApp" }));
	await expect(modal.getByAltText("QR Code para conectar o WhatsApp")).toBeVisible();
	Object.assign(state.whatsApp, { connectedPhone: "5581955554444", status: "WORKING" });
	await expect(modal.getByText("5581955554444")).toBeVisible();
	await press(modal.getByRole("button", { name: "Desconectar aparelho" }));
	await toast(page, "WhatsApp desconectado.");
	await expect(modal.getByText("Desconectado")).toBeVisible();
});

for (const role of ["manager", "unitOwner"] as const)
	test(`${role} does not reach the settings of the company`, async ({ page }) => {
		const app = await openApp(page, { role });
		silencePanelHome(app);
		await app.goto(path);
		await expect(page).toHaveURL(/\/admin\/?$/);
	});

test("the logo, icon, social links and support email can be cleared", async ({ page }) => {
	const { app, section } = await openSection(page, "Logotipo e imagens", ({ api, company }) => {
		Object.assign(api.state(branding).branding, {
			footerFacebookUrl: "https://facebook.com/aurora",
			footerInstagramUrl: "https://instagram.com/aurora",
			footerSupportEmail: "ajuda@aurora.test",
			logoUrl: `https://cdn.${company.domain}/logo.svg`,
			mobileIconUrl: `https://cdn.${company.domain}/icon.svg`,
		});
	});
	for (let index = 0; index < 2; index++)
		await section.getByRole("button", { name: "Remover imagem" }).first().click();
	await expect
		.poll(() => app.api.state(branding).branding, { timeout: 10_000 })
		.toMatchObject({ logoUrl: null, mobileIconUrl: null });

	const toggle = page.locator("section > button").filter({ hasText: "Rodapé da loja" });
	await toggle.press("Enter");
	const footer = toggle.locator("..");
	for (const label of ["E-mail de atendimento", "URL do Instagram", "URL do Facebook"])
		await footer.getByLabel(label).fill("");
	await expect
		.poll(() => app.api.state(branding).branding, { timeout: 10_000 })
		.toMatchObject({
			footerFacebookUrl: null,
			footerInstagramUrl: null,
			footerSupportEmail: null,
		});
});
