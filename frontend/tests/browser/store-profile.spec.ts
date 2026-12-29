import type { Page } from "@playwright/test";
import auth from "./support/api/domains/auth";
import branding from "./support/api/domains/branding";
import { makeAddress } from "./support/api/domains/customers";
import payments, { makeCard } from "./support/api/domains/payments";
import rewards from "./support/api/domains/rewards";
import { expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import { customerOf, expectCloses, money, toast } from "./support/store";

covers({ modals: ["AddressFormModal"], screens: ["/preferences", "/privacidade", "/profile"] });

const section = (page: Page, title: string) =>
	page.locator("section, form").filter({ has: page.getByRole("heading", { exact: true, name: title }) });

for (const path of ["/profile", "/preferences"])
	test(`a visitor signs in before ${path}`, async ({ page }) => {
		const app = await openApp(page, { role: "visitor" });
		await app.goto(path);
		await expect(page).toHaveURL(`${app.origin}/identify?redirectTo=${encodeURIComponent(path)}`);
	});

test.describe("personal data", () => {
	const save = (page: Page) => section(page, "Dados pessoais").getByRole("button", { name: "Salvar" });

	test("only valid changes are saved, and they stay", async ({ page }) => {
		const app = await openApp(page);
		await app.goto("/profile");
		const data = section(page, "Dados pessoais");
		await expect(save(page)).toBeDisabled();
		await expect(data.getByLabel("Email")).toBeDisabled();
		await data.getByLabel("CPF").fill("11111111111");
		await expect(save(page)).toBeDisabled();
		await data.getByLabel("CPF").fill("11144477735");
		await data.getByLabel("Nome").fill("Maria Souza");
		await save(page).click();
		await expect(toast(page, "Perfil atualizado!")).toBeVisible();
		await page.reload();
		await expect(data.getByLabel("Nome")).toHaveValue("Maria Souza");
		await expect(data.getByLabel("CPF")).toHaveValue("111.444.777-35");
		expect(app.api.callsTo("PATCH /customers/me")[0]?.body).toMatchObject({
			cpf: "11144477735",
			phone: "5581911111111",
		});
	});

	test("a failure keeps what was typed", async ({ page }) => {
		const app = await openApp(page);
		app.api.fail("PATCH /customers/me", 500);
		await app.goto("/profile");
		const phone = section(page, "Dados pessoais").getByLabel("Celular");
		await phone.fill("81922222222");
		await save(page).click();
		await expect(toast(page, "Não foi possível salvar. Tente novamente.")).toBeVisible();
		await expect(phone).toHaveValue("+55 (81) 92222-2222");
	});

	test("an account made by phone sets its e-mail once", async ({ page }) => {
		const app = await openApp(page);
		app.api.state(auth).user.email = "5581911111111@phone.local";
		await app.goto("/profile");
		const email = section(page, "Dados pessoais").getByLabel("Email");
		await expect(email).toHaveValue("");
		await email.fill("maria@exemplo.test");
		await save(page).click();
		await expect(email).toBeDisabled();
		await expect(email).toHaveValue("maria@exemplo.test");
	});
});

test("cashback and points appear only where the company offers them", async ({ page }) => {
	const app = await openApp(page);
	Object.assign(app.api.state(rewards), { cashbackCents: 1250, points: 80 });
	await app.goto("/profile");
	await expect(page.getByText("Cliente desde")).toBeVisible();
	await expect(page.getByText("Cashback")).toBeHidden();
	app.api.state(branding).branding.loyaltyEnabled = true;
	await page.reload();
	await expect(page.getByText(money(1250))).toBeVisible();
	await expect(page.getByText("80", { exact: true })).toBeVisible();
});

test("the password needs its confirmation and the current one", async ({ page }) => {
	const app = await openApp(page);
	await app.goto("/profile");
	const security = section(page, "Segurança");
	const save = security.getByRole("button", { name: "Salvar senha" });
	await expect(save).toBeDisabled();
	await security.getByLabel("Senha de acesso").fill("nova-senha");
	await save.click();
	await expect(toast(page, "A confirmação da nova senha não confere.")).toBeVisible();
	await security.getByLabel("Confirmar nova senha").fill("nova-senha");
	await save.click();
	await expect(toast(page, "Informe sua senha atual.")).toBeVisible();
	await expect(security.getByLabel("Senha de acesso")).toHaveValue("nova-senha");
	await security.getByLabel("Senha atual").fill("errada");
	await save.click();
	await expect(toast(page, "Não foi possível definir a senha. Tente novamente.")).toBeVisible();
	expect(app.api.state(auth).password).toBe("senha-correta");
	await security.getByLabel("Senha atual").fill("senha-correta");
	await save.click();
	await expect(toast(page, "Senha definida!")).toBeVisible();
	expect(app.api.state(auth).password).toBe("nova-senha");
});

test.describe("addresses", () => {
	const create = (page: Page) => page.getByRole("dialog", { name: "Adicionar endereço" });
	const edit = (page: Page) => page.getByRole("dialog", { name: "Editar endereço" });
	const openCreate = (page: Page) =>
		section(page, "Endereços").getByRole("button", { name: "Adicionar endereço" }).click();

	test("the form closes in every way, and cancelling saves nothing", async ({ page }) => {
		const app = await openApp(page);
		await app.goto("/profile");
		await expectCloses(page, () => openCreate(page), create(page));
		await openCreate(page);
		await create(page).getByRole("button", { name: "Cancelar" }).click();
		await expect(create(page)).toBeHidden();
		const openEdit = () => page.getByRole("button", { name: "Editar endereço" }).click();
		await expectCloses(page, openEdit, edit(page));
		expect(app.api.calls.filter(call => /^(POST|PATCH)/.test(call.key))).toEqual([]);
	});

	test("an unknown zip code is typed by hand; without a number it says S/N", async ({ page }) => {
		const app = await openApp(page);
		customerOf(app).addresses = [];
		await app.goto("/profile");
		await expect(page.getByText("Nenhum endereço cadastrado.")).toBeVisible();
		await openCreate(page);
		const form = create(page);
		await form.getByLabel("CEP").fill("99999999");
		await expect(form).toContainText("CEP não encontrado.");
		await form.getByLabel("Rua").fill("Estrada Velha");
		await form.getByRole("checkbox", { name: "Sem número" }).check();
		await form.getByLabel("Bairro").fill("Interior");
		await form.getByLabel("Cidade").fill("Recife");
		await expect(form.getByRole("button", { name: "Salvar endereço" })).toBeDisabled();
		await form.getByLabel("Estado").fill("PE");
		await form.getByRole("button", { name: "Salvar endereço" }).click();
		await expect(form).toBeHidden();
		await expect(section(page, "Endereços")).toContainText("Estrada Velha, S/N");
		await expect(toast(page, "Endereço salvo.")).toBeVisible();
	});

	test("one is edited, made the default and removed after a confirmation", async ({ page }) => {
		const app = await openApp(page);
		customerOf(app).addresses.push(makeAddress({ addressLine: "Rua do Sol", id: "sun", isDefault: false }));
		await app.goto("/profile");
		const list = section(page, "Endereços");
		await list.getByRole("button", { name: "Editar endereço" }).last().click();
		await edit(page)
			.getByRole("textbox", { name: /Número/ })
			.fill("5");
		await edit(page).getByRole("button", { name: "Salvar endereço" }).click();
		await expect(list).toContainText("Rua do Sol, 5");
		await list.getByRole("button", { name: "Definir como padrão" }).click();
		await expect(toast(page, "Endereço padrão atualizado.")).toBeVisible();
		expect(customerOf(app).addresses.find(each => each.isDefault)?.id).toBe("sun");

		const remove = list.getByRole("button", { name: "Excluir endereço" }).last();
		await remove.click();
		await expect(list).toContainText(app.company.address);
		await remove.click();
		await expect(list).not.toContainText(app.company.address);
	});

	test("a refused removal keeps the address", async ({ page }) => {
		const app = await openApp(page);
		app.api.fail("DELETE /customers/me/addresses/{addressId}", 500);
		await app.goto("/profile");
		const remove = page.getByRole("button", { name: "Excluir endereço" });
		await remove.click();
		await remove.click();
		await expect(toast(page, "Não foi possível excluir o endereço.")).toBeVisible();
		await expect(page.getByText(app.company.address)).toBeVisible();
	});
});

test("saved cards are listed and removed after a confirmation", async ({ page }) => {
	const app = await openApp(page);
	app.api.state(payments).cards = [
		makeCard(),
		makeCard({ id: "other", isDefault: false, nickname: "Viagem" }),
	];
	await app.goto("/profile");
	const cards = section(page, "Cartões salvos");
	await expect(cards).toContainText("Visa •••• 4242");
	await expect(cards).toContainText("Validade 08/99 · Cartão padrão");
	const remove = cards.getByRole("button", { name: "Excluir cartão" }).last();
	await remove.click();
	await expect(cards).toContainText("Viagem");
	await remove.click();
	await expect(cards).not.toContainText("Viagem");
	await expect(toast(page, "Cartão excluído.")).toBeVisible();

	app.api.fail("GET /payments/cards", 500);
	await page.reload();
	await expect(cards).toContainText("Não foi possível carregar seus cartões.");
});

test("the profile waits for the customer", async ({ page }) => {
	const app = await openApp(page);
	const release = app.api.hold("GET /customers/me");
	await app.goto("/profile");
	await expect(page.locator("main .animate-pulse").first()).toBeVisible();
	await expect(page.getByRole("heading", { name: "Meu perfil" })).toBeHidden();
	release();
	await expect(page.getByRole("heading", { name: "Meu perfil" })).toBeVisible();
});

test("the preferences wait for the customer", async ({ page }) => {
	const app = await openApp(page);
	const release = app.api.hold("GET /customers/me");
	await app.goto("/preferences");
	await expect(page.locator("main .animate-pulse").first()).toBeVisible();
	await expect(page.getByRole("heading", { name: "Preferências da conta" })).toBeHidden();
	release();
	await expect(page.getByRole("heading", { name: "Preferências da conta" })).toBeVisible();
	await expect(page.locator("main .animate-pulse")).toHaveCount(0);
});

test.describe("preferences", () => {
	const save = (page: Page) => page.getByRole("button", { name: "Salvar preferências" });

	test("the channels of the order updates are saved", async ({ page }) => {
		const app = await openApp(page);
		await app.goto("/preferences");
		const email = page.getByRole("checkbox", { name: /E-mail/ });
		await expect(email).toBeChecked();
		await email.uncheck();
		const recover = app.api.fail("PATCH /customers/me/notification-preferences", 500);
		await save(page).click();
		await expect(page.getByText("Não foi possível salvar as preferências.")).toBeVisible();
		await expect(email).not.toBeChecked();
		recover();
		await save(page).click();
		await expect(page.getByText("Preferências atualizadas!").first()).toBeVisible();
		await page.reload();
		await expect(email).not.toBeChecked();
		await expect(page.getByRole("checkbox", { name: /WhatsApp/ })).toBeChecked();
	});

	test("without WhatsApp in the store its option is off", async ({ page }) => {
		const app = await openApp(page);
		app.api.state(branding).branding.whatsAppEnabled = false;
		await app.goto("/preferences");
		await expect(page.getByRole("checkbox", { name: /WhatsApp/ })).toBeDisabled();
		await expect(page.getByText(/a loja precisa conectar o WhatsApp/)).toBeVisible();
	});

	test("the theme changes at once and stays; a company can forbid it", async ({ page }) => {
		const app = await openApp(page);
		await app.goto("/preferences");
		await page.getByRole("button", { name: "Tema claro" }).click();
		await page.getByRole("option", { name: "Tema escuro" }).click();
		await expect(page.locator("html")).toHaveClass(/dark/);
		await page.reload();
		await expect(page.locator("html")).toHaveClass(/dark/);
		app.api.state(branding).branding.allowThemeToggle = false;
		await page.reload();
		await expect(save(page)).toBeVisible();
		await expect(page.getByText("Aparência")).toBeHidden();
	});
});

test.describe("privacy", () => {
	const dialog = (page: Page) => page.getByRole("dialog", { name: "Preferências de cookies" });

	test("the policy identifies the company, and what it did not fill in is marked", async ({ page }) => {
		const app = await openApp(page);
		app.api.state(branding).branding.legalName = "Aurora Alimentos Ltda.";
		await app.goto("/privacidade");
		await expect(page.locator("dl")).toContainText("Aurora Alimentos Ltda.");
		await expect(page.locator("dl").getByText("Pendente de preenchimento pela empresa")).toHaveCount(3);
	});

	test("without the data of the company the policy is still readable", async ({ page }) => {
		const app = await openApp(page, { withSlug: true });
		app.api.fail("GET /branding", 500);
		await app.goto("/privacidade");
		await expect(page.getByRole("alert")).toContainText("Não foi possível carregar os dados da empresa.", {
			timeout: 15_000,
		});
		await expect(page.locator("dl")).toBeHidden();
		await expect(page.getByRole("heading", { level: 2 })).toHaveCount(10);
	});

	test("the cookie choices open from the policy, close in every way and are kept", async ({ page }) => {
		const app = await openApp(page);
		await app.goto("/privacidade");
		const open = () => page.getByRole("button", { name: "Preferências de cookies" }).click();
		await expectCloses(page, open, dialog(page));
		await open();
		await expect(dialog(page).getByRole("checkbox", { name: /Necessários/ })).toBeDisabled();
		await dialog(page)
			.getByRole("checkbox", { name: /Análise/ })
			.check();
		await dialog(page).getByRole("button", { name: "Descartar" }).click();
		await expect(dialog(page)).toBeHidden();
		await open();
		await expect(dialog(page).getByRole("checkbox", { name: /Análise/ })).not.toBeChecked();
		await dialog(page)
			.getByRole("checkbox", { name: /Análise/ })
			.check();
		await dialog(page).getByRole("button", { exact: true, name: "Salvar" }).click();
		await expect(dialog(page)).toBeHidden();
		await page.reload();
		await open();
		await expect(dialog(page).getByRole("checkbox", { name: /Análise/ })).toBeChecked();
		await expect(dialog(page).getByRole("checkbox", { name: /Marketing/ })).not.toBeChecked();
	});

	test("someone new is asked once about cookies", async ({ page }) => {
		const app = await openApp(page);
		await page.addInitScript(() => {
			if (sessionStorage.getItem("asked")) return;
			sessionStorage.setItem("asked", "yes");
			localStorage.setItem("privacy-consent", JSON.stringify({ state: { decidedAt: null }, version: 0 }));
		});
		await app.goto("/privacidade");
		const banner = page.getByRole("region", { name: "Sua privacidade importa" });
		await banner.getByRole("button", { name: "Recusar" }).click();
		await expect(banner).toBeHidden();
		await page.reload();
		await expect(page.getByRole("heading", { name: "Política de privacidade" })).toBeVisible();
		await expect(banner).toBeHidden();
	});
});
