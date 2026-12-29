import type { Page } from "@playwright/test";
import { reply } from "./support/api/domain";
import auth from "./support/api/domains/auth";
import customerOrders from "./support/api/domains/customer-orders";
import { expect, openApp, type Role, test } from "./support/app";
import { covers } from "./support/coverage";

covers({ screens: ["/identify", "/identify/magic-link", "/reset-password"] });

const contact = (page: Page) => page.getByLabel(/Contato/);
const sendLink = (page: Page) => page.getByRole("button", { name: "Enviar link de acesso" });

test.describe("link by e-mail", () => {
	test("only a valid contact can be sent, and the link can be asked for again after a while", async ({
		page,
	}) => {
		await page.clock.install();
		const app = await openApp(page, { role: "visitor" });
		await app.goto("/identify?redirectTo=/profile");
		await expect(sendLink(page)).toBeDisabled();
		await contact(page).fill("maria@");
		await expect(sendLink(page)).toBeDisabled();
		await contact(page).fill("maria@exemplo.test");
		await sendLink(page).click();
		await expect(page.getByText(/Enviamos um link de acesso para maria@exemplo.test/)).toBeVisible();
		expect(app.api.callsTo("POST /auth/request-magic-link")[0]?.body).toEqual({
			email: "maria@exemplo.test",
			metadata: { redirectTo: "/profile", unitId: "" },
		});
		await expect(page.getByRole("button", { name: /Reenviar em/ })).toBeDisabled();
		// One tick at a time: each one schedules the next.
		for (let second = 0; second < 31; second++) await page.clock.runFor(1000);
		await page.getByRole("button", { name: "Reenviar link" }).click();
		await expect(page.getByText("Link reenviado!")).toBeVisible();
		await page.getByRole("button", { name: "Usar outro e-mail" }).click();
		await expect(contact(page)).toHaveValue("maria@exemplo.test");
	});

	test("a failure is shown and keeps the contact", async ({ page }) => {
		const app = await openApp(page, { role: "visitor" });
		app.api.fail("POST /auth/request-magic-link", 500);
		await app.goto("/identify");
		await contact(page).fill("maria@exemplo.test");
		await sendLink(page).click();
		await expect(page.getByRole("alert")).toContainText("Não foi possível enviar o link.");
		await expect(contact(page)).toHaveValue("maria@exemplo.test");
	});
});

test.describe("code by WhatsApp", () => {
	const send = (page: Page) => page.getByRole("button", { name: "Enviar código" });

	test("a wrong code is refused and the right one signs in", async ({ page }) => {
		const app = await openApp(page, { role: "visitor" });
		await app.goto("/centro");
		await expect(page.getByRole("heading", { level: 1, name: app.company.unit })).toBeVisible();
		await app.goto("/identify");
		await contact(page).fill("81911111111");
		await expect(contact(page)).toHaveValue("(81) 91111-1111");
		await send(page).click();
		await expect(page.getByText("Código enviado. Confira seu WhatsApp.")).toBeVisible();
		expect(app.api.callsTo("POST /auth/phone-number/send-otp")[0]?.body).toEqual({
			phoneNumber: "+5581911111111",
		});

		const code = page.getByLabel(/Código de acesso/);
		const verify = page.getByRole("button", { name: "Verificar código" });
		await code.fill("12345");
		await expect(verify).toBeDisabled();
		await code.fill("000000");
		await verify.click();
		await expect(page.getByRole("alert")).toContainText("Código inválido ou expirado.");
		await code.fill("123456");
		await verify.click();
		await expect(page).toHaveURL(`${app.origin}/orders`);
	});

	test("a store without it sends the customer to the e-mail; too many attempts wait", async ({ page }) => {
		const app = await openApp(page, { role: "visitor" });
		app.api.state(auth).otp = null;
		await app.goto("/identify");
		await contact(page).fill("81911111111");
		await send(page).click();
		await expect(page.getByRole("alert")).toContainText(
			"Login por celular não foi habilitado. Entre por e-mail.",
		);
		app.api.fail("POST /auth/phone-number/send-otp", reply(429, { message: "TOO_MANY_REQUESTS" }));
		await send(page).click();
		await expect(page.getByRole("alert")).toContainText("Muitas tentativas.");
		await expect(page.getByText("Entrada com senha disponível somente por e-mail.")).toBeVisible();
	});
});

test.describe("password", () => {
	async function signIn(page: Page, email: string, password: string) {
		await page.getByRole("button", { name: "Entrar com senha" }).click();
		await page.getByLabel(/E-mail/).fill(email);
		await page.getByLabel(/Senha/).fill(password);
		await page.getByRole("button", { name: "Entrar com senha" }).click();
	}

	test("a wrong password is refused and the right one goes on to where the customer was", async ({
		page,
	}) => {
		const app = await openApp(page, { role: "visitor" });
		await app.goto("/identify?redirectTo=/profile");
		const { email } = app.api.state(auth).user;
		await signIn(page, email, "errada");
		await expect(page.getByRole("alert")).toContainText("E-mail ou senha inválidos.");
		await expect(page.getByLabel(/E-mail/)).toHaveValue(email);
		await page.getByLabel(/Senha/).fill("senha-correta");
		await page.getByRole("button", { name: "Entrar com senha" }).click();
		await expect(page).toHaveURL(`${app.origin}/profile`);
	});

	test("a phone number cannot use a password", async ({ page }) => {
		const app = await openApp(page, { role: "visitor" });
		await app.goto("/identify");
		await page.getByRole("button", { name: "Entrar com senha" }).click();
		await page.getByLabel(/E-mail/).fill("81911111111");
		await expect(page.getByRole("alert")).toContainText("Para entrar com senha, informe um e-mail válido.");
		await expect(page.getByRole("button", { name: "Entrar com senha" })).toBeDisabled();
	});
});

for (const [role, path] of [
	["customer", "/orders"],
	["owner", "/admin"],
	["kitchen", "/admin/orders"],
] as [Role, string][])
	test(`someone already signed in as ${role} goes to ${path}`, async ({ page }) => {
		const app = await openApp(page, { role });
		await app.goto("/identify");
		await expect(page).toHaveURL(`${app.origin}${path}`);
		// The panel is proved by its own specs: here only the destination matters.
		await page.goto("about:blank");
		app.problems.length = 0;
	});

test("a courier who signs in goes to the deliveries, wherever the link pointed to", async ({ page }) => {
	const app = await openApp(page, { role: "visitor" });
	const { user } = app.api.state(auth);
	user.role = "courier";
	const leavePanel = async () => {
		await expect(page).toHaveURL(`${app.origin}/admin/orders`);
		// The panel is proved by its own specs: here only the destination matters.
		await page.goto("about:blank");
		app.problems.length = 0;
	};
	await app.goto("/identify?redirectTo=/profile");
	await page.getByRole("button", { name: "Entrar com senha" }).click();
	await page.getByLabel(/E-mail/).fill(user.email);
	await page.getByLabel(/Senha/).fill("senha-correta");
	await page.getByRole("button", { name: "Entrar com senha" }).click();
	await leavePanel();

	app.api.state(auth).signedIn = false;
	await app.goto("/identify/magic-link?token=link-valido&redirectTo=/profile");
	await leavePanel();
});

test("an address outside the store is never followed after signing in", async ({ page }) => {
	const app = await openApp(page);
	await app.goto("/identify?redirectTo=//malicioso.test");
	await expect(page).toHaveURL(`${app.origin}/orders`);
});

test.describe("sign-in link", () => {
	test("it signs in once: opened again, it is refused", async ({ page }) => {
		const app = await openApp(page, { role: "visitor" });
		await app.goto("/identify/magic-link?token=link-valido&redirectTo=/profile");
		await expect(page).toHaveURL(`${app.origin}/profile`);
		await expect(page.getByRole("heading", { name: "Meu perfil" })).toBeVisible();
		await app.goto("/identify/magic-link?token=link-valido&redirectTo=/profile");
		await expect(page.getByText("Este link é inválido ou expirou.")).toBeVisible();
	});

	test("an expired link does not sign in", async ({ page }) => {
		const app = await openApp(page, { role: "visitor" });
		await app.goto("/identify/magic-link?token=vencido");
		await expect(page.getByText("Este link é inválido ou expirou.")).toBeVisible();
		await app.goto("/orders");
		await expect(page.getByText("Entre para ver seus pedidos.")).toBeVisible();
	});

	test("opened in another browser, it brings the cart back to the checkout", async ({ page }) => {
		const app = await openApp(page, { role: "visitor" });
		app.api.state(customerOrders).drafts.draft = {
			deliveryMethod: "pickup",
			items: [
				{
					id: "item",
					lineKey: "item",
					note: "sem açúcar",
					options: [],
					priceCents: 2000,
					productFees: [],
					productId: "product",
					quantity: 2,
					title: app.company.product,
				},
			],
			slug: app.company.slug,
			unitSlug: "centro",
		};
		await app.goto("/identify/magic-link?token=link-valido&draftId=draft&unitId=centro");
		await expect(page).toHaveURL(`${app.origin}/centro/checkout`);
		await expect(page.locator("article")).toContainText(app.company.product);
		await expect(page.locator("article").getByRole("textbox")).toHaveValue("sem açúcar");
		await expect(page.getByText("Endereço para retirada")).toBeVisible();
	});
});

test.describe("new password", () => {
	const password = (page: Page) => page.getByLabel(/^Nova senha/);
	const confirmation = (page: Page) => page.getByLabel(/^Confirme a nova senha/);
	const submit = (page: Page) => page.getByRole("button", { name: "Definir senha" });

	test("it checks the fields before sending, then leads to the sign-in", async ({ page }) => {
		const app = await openApp(page, { role: "visitor" });
		await app.goto("/reset-password?token=senha-valido");
		await password(page).fill("12345");
		await confirmation(page).fill("12345");
		await submit(page).click();
		await expect(page.getByText("A senha deve ter pelo menos 6 caracteres.")).toBeVisible();
		await password(page).fill("123456");
		await submit(page).click();
		await expect(page.getByText("As senhas não coincidem.")).toBeVisible();
		expect(app.api.callsTo("POST /auth/reset-password")).toEqual([]);
		await confirmation(page).fill("123456");
		await submit(page).click();
		await expect(page.getByText("Senha definida. Agora você pode entrar na sua conta.")).toBeVisible();
		expect(app.api.state(auth).password).toBe("123456");
		await page.getByRole("button", { name: "Ir para o login" }).click();
		await expect(page).toHaveURL(`${app.origin}/identify`);
	});

	test("a used, expired or missing link is refused and keeps what was typed", async ({ page }) => {
		const app = await openApp(page, { role: "visitor" });
		for (const address of ["/reset-password?token=usado", "/reset-password"]) {
			await app.goto(address);
			await password(page).fill("123456");
			await confirmation(page).fill("123456");
			await submit(page).click();
			await expect(page.getByText("Este link é inválido, expirou ou já foi utilizado.")).toBeVisible();
			await expect(password(page)).toHaveValue("123456");
		}
		expect(app.api.state(auth).password).toBe("senha-correta");
	});

	test("without connection it says so and can be tried again", async ({ page }) => {
		const app = await openApp(page, { role: "visitor" });
		const recover = app.api.fail("POST /auth/reset-password", "offline");
		await app.goto("/reset-password?token=senha-valido");
		await password(page).fill("123456");
		await confirmation(page).fill("123456");
		await submit(page).click();
		await expect(page.getByText("Não foi possível definir a senha. Tente novamente.")).toBeVisible();
		recover();
		await submit(page).click();
		await expect(page.getByText("Senha definida. Agora você pode entrar na sua conta.")).toBeVisible();
	});
});
