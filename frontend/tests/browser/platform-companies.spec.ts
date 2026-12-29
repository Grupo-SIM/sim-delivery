import type { Page } from "@playwright/test";
import companies from "./support/api/domains/companies";
import platformFees, { makeCompanyFees, makeFee } from "./support/api/domains/platform-fees";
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

covers({
	modals: ["CompanyFeesModal", "EditCompanyModal", "ProvisionOwnerModal", "WithdrawalSettingsModal"],
	screens: ["/admin/platform/companies"],
});

const path = "/admin/platform/companies";
const row = (page: Page, name: string) => page.getByRole("row", { name: new RegExp(name) });
const action = (page: Page, name: string) =>
	row(page, "Sucos Brisa").getByRole("button", { exact: true, name });
const dialog = (page: Page, name: string) => page.getByRole("dialog", { exact: true, name });

test("companies are listed, searched and flagged when their fees do not cover the cost", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	app.api.state(platformFees).underCoveredCompanies = ["sucos-brisa"];
	await app.goto(path);
	const warning = "Taxas não configuradas ou abaixo da cobertura (prejuízo).";
	await expect(row(page, "Padaria Aurora")).toContainText("padaria-aurora");
	await expect(row(page, "Sucos Brisa").getByLabel(warning)).toBeVisible();
	await expect(row(page, "Padaria Aurora").getByLabel(warning)).toBeHidden();
	await page.getByLabel("Buscar empresas").fill("brisa");
	await expect(row(page, "Padaria Aurora")).toBeHidden();
	await expect(row(page, "Sucos Brisa")).toBeVisible();
	await page.getByLabel("Buscar empresas").fill("nenhuma");
	await expect(page.getByText("Nenhuma empresa ainda.")).toBeVisible();
});

test("shows the loading state and the failure of the API", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	await loadsAndFails(app, {
		error: "Não foi possível carregar as empresas.",
		key: "GET /companies",
		path,
	});
});

test("a company is created with a slug from its name; a taken slug is explained", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	await app.goto(path);
	const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Criar empresa" }) });
	const create = form.getByRole("button", { name: "Criar empresa" });
	await expect(create).toBeDisabled();
	await form.getByLabel("Nome").fill("Sucos Brisa");
	await expect(form.getByLabel("Slug")).toHaveValue("sucos-brisa");
	await press(create);
	await expect(form.getByText("Este slug já está em uso.")).toBeVisible();
	await expect(form.getByLabel("Nome")).toHaveValue("Sucos Brisa");

	await form.getByLabel("Nome").fill("Café & Pão");
	await expect(form.getByLabel("Slug")).toHaveValue("cafe-pao");
	await form.getByLabel("Slug").fill("cafe-e-pao");
	app.api.fail("POST /companies", 500, { times: 1 });
	await press(create);
	await expect(form.getByText("Não foi possível criar a empresa.")).toBeVisible();
	await press(create);
	await expect(row(page, "Café & Pão")).toContainText("cafe-e-pao");
	await expect(form.getByLabel("Nome")).toHaveValue("");
});

test("name, slug and addresses of a company are changed", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	await app.goto(path);
	const title = "Editar empresa — Sucos Brisa";
	const editor = dialog(page, title);
	await closesEveryWay(page, { cancel: "Descartar", open: action(page, "Editar"), title });

	await action(page, "Editar").press("Enter");
	const save = editor.getByRole("button", { name: "Salvar" });
	await editor.getByLabel("URL do frontend").fill("loja.brisa.test/cardapio");
	await press(save);
	await expect(editor.locator("input:invalid")).toHaveAttribute("name", "company-site-url");
	expect(app.api.callsTo("PATCH /companies/{companyId}")).toHaveLength(0);

	await editor.getByLabel("URL do frontend").fill("https://sucos.brisa.test");
	await editor.getByLabel("Slug").fill("padaria-aurora");
	await press(save);
	await toast(page, "Este slug já está em uso.");
	await expect(editor.getByLabel("URL do frontend")).toHaveValue("https://sucos.brisa.test");
	await editor.getByLabel("Slug").fill("sucos");
	await press(save);
	await toast(page, "Empresa atualizada com sucesso.");
	await expect(editor).toBeHidden();
	await expect(row(page, "Sucos Brisa").getByRole("cell").nth(1)).toHaveText("sucos");
	await action(page, "Editar").press("Enter");
	await expect(editor.getByLabel("URL do frontend")).toHaveValue("https://sucos.brisa.test");
});

test("an owner is created by email or with a password", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	app.api.state(companies).takenEmails.push("ocupado@brisa.test");
	await app.goto(path);
	const title = "Criar dono — Sucos Brisa";
	const owner = dialog(page, title);
	const open = action(page, "Criar dono");
	await closesEveryWay(page, { cancel: "Descartar", open, title });

	await open.press("Enter");
	const save = owner.getByRole("button", { name: "Salvar" });
	await expect(save).toBeDisabled();
	await owner.getByLabel("Email do dono").fill("ocupado@brisa.test");
	await press(save);
	await toast(
		page,
		"Não foi possível criar o dono. Verifique se o email já está cadastrado e tente novamente.",
	);
	await expect(owner.getByLabel("Email do dono")).toHaveValue("ocupado@brisa.test");
	await owner.getByLabel("Email do dono").fill("dona@brisa.test");
	await press(save);
	await toast(page, "Dono criado. Email para definição de senha enviado.");
	await expect(owner).toBeHidden();

	await open.press("Enter");
	await owner.getByLabel("Email do dono").fill("socio@brisa.test");
	await owner.getByLabel("Senha (opcional)").fill("segredo1");
	await press(save);
	await toast(page, "Dono criado com sucesso.");
	expect(app.api.callsTo("POST /companies/{companyId}/owner").map(call => call.body)).toEqual([
		{ email: "ocupado@brisa.test" },
		{ email: "dona@brisa.test" },
		{ email: "socio@brisa.test", password: "segredo1" },
	]);
});

test("the document, the Pix key and the minimum of the withdrawals are configured", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	await app.goto(path);
	const title = "Configuração financeira — Sucos Brisa";
	const settings = dialog(page, title);
	const open = action(page, "Configuração financeira");
	await closesEveryWay(page, { cancel: "Descartar", open, title });

	await open.press("Enter");
	const save = settings.getByRole("button", { name: "Salvar" });
	await expect(save).toBeEnabled();
	await choose(
		settings.getByLabel("Documento de pedidos e saques"),
		"Empresa — um único CPF/CNPJ e saldo para toda a empresa",
	);
	await expect(save).toBeDisabled();
	await settings.getByLabel("CPF ou CNPJ").fill("11222333000180");
	await expect(settings.getByLabel("CPF ou CNPJ")).toHaveValue("11.222.333/0001-80");
	await expect(save).toBeDisabled();
	await settings.getByLabel("CPF ou CNPJ").fill("11222333000181");
	await expect(save).toBeEnabled();
	await settings.getByLabel("Aplicar valor mínimo local").press("Space");
	await expect(save).toBeDisabled();
	await settings.getByRole("textbox", { exact: true, name: "Valor mínimo" }).fill("150,50");
	await settings.getByLabel("Chave Pix padrão").fill("financeiro@brisa.test");
	const recover = app.api.fail("PATCH /companies/{companyId}/withdrawal-settings", 500);
	await press(save);
	await dismissAlert(page, "Não foi possível salvar a configuração financeira.");
	await expect(settings.getByLabel("Chave Pix padrão")).toHaveValue("financeiro@brisa.test");
	recover();
	await press(save);
	await toast(page, "Configuração financeira salva.");
	await expect(settings).toBeHidden();
	expect(app.api.callsTo("PATCH /companies/{companyId}/withdrawal-settings").at(-1)!.body).toEqual({
		cnpj: "11222333000181",
		cnpjSource: "COMPANY",
		minimumCents: 15_050,
		pixKey: "financeiro@brisa.test",
	});
	await open.press("Enter");
	await expect(settings.getByRole("textbox", { exact: true, name: "Valor mínimo" })).toHaveValue("R$ 150,5");
	await expect(settings.getByLabel("CPF ou CNPJ")).toHaveValue("11.222.333/0001-81");
});

test("seller fees below the acquirer cost are flagged before saving", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	await app.goto(path);
	const title = "Taxas de Sucos Brisa";
	const fees = dialog(page, title);
	const open = action(page, "Taxas efetivas");
	await closesEveryWay(page, { cancel: "Descartar", open, title });

	await open.press("Enter");
	const credit = fees.getByRole("row", { name: /Crédito 1x/ });
	await expect(credit).toContainText("3% + R$ 0,50");
	await expect(credit).toContainText("Coberto");
	await fees.getByLabel("Percentual do vendedor (Crédito 1x)").fill("2,5");
	await expect(credit).toContainText("Abaixo do custo");
	await expect(fees.getByRole("alert")).toContainText("não cobrem o custo das adquirentes");
	await fees.getByLabel("Aceitar Crédito 1x").press("Space");
	await expect(credit).toContainText("Modalidade não aceita");
	await expect(fees.getByRole("alert")).toBeHidden();
	await fees.getByLabel("Aceitar Crédito 1x").press("Space");
	await fees.getByLabel("Percentual do vendedor (Crédito 1x)").fill("4,5");
	await expect(credit).toContainText("4,5% + R$ 0,50");
	await expect(credit).toContainText("Coberto");
	await fees.getByLabel("Aceitar Pix").press("Space");

	const recover = app.api.fail("PUT /platform-fees/by-company/{companyId}", 422);
	await press(fees.getByRole("button", { name: "Salvar" }));
	await dismissAlert(page, "Não foi possível salvar. As taxas podem estar abaixo do custo");
	await expect(credit).toContainText("4,5% + R$ 0,50");
	recover();
	await press(fees.getByRole("button", { name: "Salvar" }));
	await toast(page, "Taxas da empresa atualizadas.");
	await expect(fees).toBeHidden();
	const saved = app.api.state(platformFees).companyFees["sucos-brisa"]!;
	expect(saved.disabledLanes).toEqual(["PIX/1"]);
	expect(saved.seller.lanes).toContainEqual({
		channel: "ONLINE",
		fixedCents: 50,
		installments: 1,
		method: "CREDIT_CARD",
		ratePpm: 45_000,
	});
});

test("a buyer fee gets its own value for one company and goes back to the default", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	app.api.state(platformFees).companyFees["sucos-brisa"] = makeCompanyFees({ mode: "BOTH" });
	await app.goto(path);
	const fees = dialog(page, "Taxas de Sucos Brisa");
	const own = dialog(page, "Taxa da empresa · Taxa de serviço");
	await action(page, "Taxas efetivas").press("Enter");
	await expect(fees.getByText("Por produto · 4,00% · Associada")).toBeVisible();
	const edit = fees.getByRole("button", { name: "Editar associação de Taxa de serviço" });
	await edit.press("Enter");
	await expect(own.getByText("Herdado da plataforma")).toBeVisible();
	await expect(own.getByRole("button", { name: "Restaurar padrão" })).toBeDisabled();
	await own.getByLabel("Percentual próprio de Taxa de serviço").fill("6");
	await press(own.getByRole("button", { name: "Descartar" }));
	await expect(own).toBeHidden();
	await expect(fees.getByText("Por produto · 4,00% · Associada")).toBeVisible();
	await edit.press("Enter");
	await page.keyboard.press("Escape");
	await expect(own).toBeHidden();
	await expect(fees).toBeVisible();
	await edit.press("Enter");
	await expect(own).toBeVisible();
	await page.goBack();
	await expect(own).toBeHidden();
	await expect(fees).toBeVisible();

	await edit.press("Enter");
	await own.getByLabel("Percentual próprio de Taxa de serviço").fill("6");
	await own.getByLabel("Valor fixo próprio de Taxa de serviço").fill("1,5");
	await press(own.getByRole("button", { name: "Salvar" }));
	await expect(fees.getByText(/Por produto · 6,00% \+ R\$\s1,50 · Associada/)).toBeVisible();
	expect(app.api.state(platformFees).associations).toEqual({});
	await press(fees.getByRole("button", { name: "Salvar" }));
	await expect(fees).toBeHidden();
	expect(app.api.state(platformFees).associations).toEqual({
		"fee/sucos-brisa": { active: true, fixedOverride: 150, percentageOverride: 600 },
	});

	await action(page, "Taxas efetivas").press("Enter");
	await edit.press("Enter");
	await expect(own.getByText("Personalizado para esta empresa")).toBeVisible();
	await press(own.getByRole("button", { name: "Restaurar padrão" }));
	await expect(fees.getByText("Por produto · 4,00% · Associada")).toBeVisible();
	await press(fees.getByRole("button", { name: "Salvar" }));
	await expect(fees).toBeHidden();
	expect(app.api.state(platformFees).associations).toEqual({});
});

test("a total set by SimIntPay is shown until a fee is associated again", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	const state = app.api.state(platformFees);
	state.fees = [makeFee({ active: false })];
	state.companyFees["sucos-brisa"] = makeCompanyFees({
		buyerFeeOverride: {
			order: { fixedValue: 100, percentageValue: 600 },
			product: { fixedValue: 0, percentageValue: 0 },
		},
		mode: "ADDITIVE_ONLY",
	});
	await app.goto(path);
	const fees = dialog(page, "Taxas de Sucos Brisa");
	await action(page, "Taxas efetivas").press("Enter");
	const notice = fees.getByText("foi definido pela SimIntPay");
	await expect(notice).toBeVisible();
	await expect(fees.getByText(/6% \+ R\$\s1,00/).first()).toBeVisible();
	await choose(fees.getByLabel("Taxa a associar"), "Taxa de serviço");
	await press(fees.getByRole("button", { name: "Associar taxa" }));
	await toast(page, "Taxa de serviço associada");
	await expect(notice).toBeHidden();
	await press(fees.getByRole("button", { name: "Salvar" }));
	await expect(fees).toBeHidden();
	expect(state.companyFees["sucos-brisa"]!.buyerFeeOverride).toBeNull();
	expect(state.associations["fee/sucos-brisa"]!.active).toBe(true);
});

test("the fees of a company that cannot be loaded are not shown as zero", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	app.api.fail("GET /platform-fees/by-company/{companyId}", 502);
	await app.goto(path);
	await action(page, "Taxas efetivas").press("Enter");
	const fees = dialog(page, "Taxas de Sucos Brisa");
	await expect(fees.getByText("Não foi possível carregar as taxas da empresa.")).toBeVisible({
		timeout: 25_000,
	});
	await expect(fees.getByRole("button", { name: "Salvar" })).toBeHidden();
});

test("the visual identity template is downloaded", async ({ page }) => {
	const app = await openApp(page, { role: "superAdmin" });
	await app.goto(path);
	const download = page.waitForEvent("download");
	await action(page, "Baixar identidade visual de Sucos Brisa").press("Enter");
	expect((await download).suggestedFilename()).toContain("sucos-brisa");
	await toast(page, "Template de identidade visual preparado para download.");
});

test("an owner is sent back to the panel", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	silencePanelHome(app);
	await app.goto(path);
	await expect(page).toHaveURL(/\/admin\/?$/);
	expect(app.api.callsTo("GET /companies")).toHaveLength(0);
});
