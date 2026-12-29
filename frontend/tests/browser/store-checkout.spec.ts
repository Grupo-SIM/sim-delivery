import type { Page } from "@playwright/test";
import auth from "./support/api/domains/auth";
import customerOrders from "./support/api/domains/customer-orders";
import { makeAddress } from "./support/api/domains/customers";
import payments, { makeCard, settlePayment } from "./support/api/domains/payments";
import storefront, { makeMenuItem, makeOption, makeOptionGroup } from "./support/api/domains/public";
import rewards from "./support/api/domains/rewards";
import units from "./support/api/domains/units";
import { type App, expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import { customerOf, expectCloses, money, seedCart, setMenu } from "./support/store";

covers({
	modals: ["AddressSelectorModal"],
	screens: ["/$unitId/checkout", "/$unitId/checkout/thank-you"],
});

const place = (page: Page) => page.getByRole("button", { name: "Fazer pedido" });
const summary = (page: Page) => page.locator("section").filter({ hasText: "Subtotal dos itens" });
const alert = (page: Page) => page.getByRole("dialog", { name: "Atenção" });

/** Opens the review with one product of R$ 20,00 in the cart and a delivery of R$ 5,00. */
async function openReview(page: Page, prepare?: (app: App) => void) {
	const app = await openApp(page);
	prepare?.(app);
	await seedCart(app);
	await app.goto("/centro/checkout");
	await expect(place(page)).toBeVisible();
	return app;
}

async function openPayment(page: Page, prepare?: (app: App) => void) {
	const app = await openReview(page, prepare);
	await place(page).click();
	await expect(page.getByRole("heading", { name: "Pagamento" })).toBeVisible();
	return app;
}

async function fillCard(page: Page, number = "4242424242424242") {
	await page.getByLabel("Nome no cartão").fill("Maria Silva");
	await page.getByLabel("Número do cartão").fill(number);
	await page.getByLabel("Validade").fill("0899");
	await page.getByRole("textbox", { name: /^CVC/ }).fill("123");
}

test.describe("review", () => {
	test("an empty cart goes back to the menu", async ({ page }) => {
		const app = await openApp(page);
		await app.goto("/centro/checkout");
		await expect(page).toHaveURL(`${app.origin}/centro`);
	});

	test("emptying the cart here goes back to the menu", async ({ page }) => {
		const app = await openReview(page);
		await page.getByRole("button", { name: "Excluir item" }).click();
		await expect(page).toHaveURL(`${app.origin}/centro`);
	});

	test("the quantity changes the total, and the order waits for the new one", async ({ page }) => {
		const app = await openReview(page);
		await expect(summary(page)).toContainText(money(2500));
		const release = app.api.hold("POST /orders/fees/quote");
		await page.getByRole("button", { name: "Aumentar quantidade" }).click();
		await expect(place(page)).toBeDisabled();
		release();
		await expect(place(page)).toBeEnabled();
		await expect(summary(page)).toContainText(money(4500));
	});

	test("changing the options of a product keeps the customer in the checkout", async ({ page }) => {
		const product = makeMenuItem({
			id: "acai",
			optionGroups: [
				makeOptionGroup("Tamanho", {
					options: [makeOption("300 ml"), makeOption("500 ml", { priceDeltaCents: 500 })],
				}),
			],
			title: "Açaí",
		});
		const app = await openApp(page);
		setMenu(app, product);
		await seedCart(app);
		await app.goto("/centro");
		await page.locator(".store-cart-bar").getByRole("button").click();
		await page.getByRole("button", { name: "Finalizar pedido" }).last().click();
		await page.getByRole("button", { name: "Editar produto" }).click();
		const dialog = page.getByRole("dialog", { name: "Açaí" });
		await dialog.locator("[role=checkbox]").filter({ hasText: "500 ml" }).press("Enter");
		await dialog.getByRole("button", { name: /Adicionar/ }).click();
		await expect(dialog).toBeHidden();
		await expect(page.locator("article")).toContainText("Tamanho: 500 ml");
		await expect(summary(page)).toContainText(money(3000));
		await expect(page).toHaveURL(`${app.origin}/centro/checkout`);
	});

	test("the fees are detailed in a modal", async ({ page }) => {
		await openReview(page, app => {
			app.api.state(customerOrders).fees = [
				{
					amountCents: 300,
					components: [
						{ amountCents: 100, name: "Embalagem" },
						{ amountCents: 200, name: "Serviço" },
					],
					id: "fee",
					name: "Taxas",
				},
			];
		});
		await expect(summary(page)).toContainText(money(2800));
		const dialog = page.getByRole("dialog", { name: "Taxas" });
		const open = () => page.getByRole("button", { name: "Ver detalhes das taxas" }).click();
		await open();
		await expect(dialog).toContainText(/Embalagem\s*R\$\s1,00/);
		await expect(dialog).toContainText(/Total de taxas\s*R\$\s3,00/);
		await page.keyboard.press("Escape");
		await expectCloses(page, open, dialog);
	});

	test("only a note that changed asks for the price again", async ({ page }) => {
		const app = await openReview(page);
		const note = page.getByPlaceholder("Ex: sem cebola, molho à parte");
		await note.focus();
		await note.blur();
		// Longer than the wait after the last key.
		await page.waitForTimeout(600);
		expect(app.api.callsTo("POST /orders/fees/quote")).toHaveLength(1);
		await note.fill("sem açúcar");
		await expect.poll(() => app.api.callsTo("POST /orders/fees/quote").length).toBe(2);
	});

	test("without the quote of the fees there is no order", async ({ page }) => {
		await openReview(page, app => app.api.fail("POST /orders/fees/quote", 500));
		await expect(page.getByText("Não foi possível calcular as taxas. Tente novamente.")).toBeVisible();
		await expect(place(page)).toBeDisabled();
	});

	test("a coupon is refused, applied and removed", async ({ page }) => {
		const app = await openReview(page, each => {
			each.api.state(storefront).coupons.PROMO5 = {
				couponId: "coupon",
				discountCents: 500,
				type: "fixed",
				value: 500,
			};
		});
		const input = page.getByPlaceholder("PROMO10");
		const apply = page.getByRole("button", { exact: true, name: "Aplicar" });
		await expect(apply).toBeDisabled();
		await input.fill("nada");
		await apply.click();
		await expect(page.getByText("Cupom inválido ou não aplicável.")).toBeVisible();
		await expect(input).toHaveValue("NADA");
		await input.fill("promo5");
		await apply.click();
		await expect(summary(page)).toContainText(/Desconto−R\$\s5,00/);
		await expect(summary(page)).toContainText(money(2000));
		expect(app.api.callsTo("POST /public/coupons/validate").at(-1)?.body).toMatchObject({
			code: "PROMO5",
			orderSubtotal: 2000,
		});

		await page.reload();
		await expect(summary(page)).toContainText(money(2000));
		await page.getByRole("button", { exact: true, name: "Remover" }).click();
		await expect(summary(page)).toContainText(money(2500));
	});

	test("cashback and points pay up to the products, never the delivery", async ({ page }) => {
		const app = await openReview(page, each => {
			each.api.state(units).units[0]!.loyaltyEnabled = true;
			Object.assign(each.api.state(rewards), { cashbackCents: 1500, points: 9000 });
		});
		await page.getByRole("button", { exact: true, name: "Usar" }).click();
		await expect(summary(page)).toContainText(/Cashback resgatado−R\$\s15,00/);
		await page.getByRole("button", { name: "Usar pontos" }).click();
		await expect(summary(page)).toContainText(/Pontos resgatados−R\$\s5,00/);
		await expect(summary(page)).toContainText(/TotalR\$\s5,00/);
		expect(app.api.callsTo("POST /orders/fees/quote").at(-1)?.body).toMatchObject({ discountCents: 2000 });
		await page.getByRole("button", { exact: true, name: "Remover" }).first().click();
		await expect(summary(page)).not.toContainText("Cashback resgatado");
	});

	test("a closed unit takes no orders", async ({ page }) => {
		await openReview(page, app => {
			app.api.state(units).units[0]!.isOpenNow = false;
		});
		await expect(page.getByText(/Esta unidade está fechada no momento/)).toBeVisible();
		await expect(place(page)).toBeDisabled();
	});

	test("pickup needs no address and charges no delivery", async ({ page }) => {
		const app = await openReview(page, each => {
			customerOf(each).addresses = [];
		});
		await expect(page.getByText("Endereço obrigatório para fazer o pedido.")).toBeVisible();
		await expect(place(page)).toBeDisabled();
		await page.getByRole("button", { exact: true, name: "Retirada" }).click();
		await expect(page.getByText("Endereço para retirada")).toBeVisible();
		await expect(summary(page)).toContainText(/TotalR\$\s20,00/);
		await expect(place(page)).toBeEnabled();
		expect(app.api.callsTo("POST /orders")).toEqual([]);
	});

	test("the freight follows the address, and one out of reach blocks the order", async ({ page }) => {
		const app = await openReview(page, each => {
			customerOf(each).addresses = [
				makeAddress({ latitude: -8, longitude: -34 }),
				makeAddress({
					addressLine: "Rua Distante",
					id: "far",
					isDefault: false,
					latitude: -9,
					longitude: -35,
				}),
			];
			each.api.state(storefront).freight.deliveryFee = 800;
		});
		await expect(page.getByText(/Previsão de entrega: 30/)).toBeVisible();
		await expect(summary(page)).toContainText(money(2800));
		app.api.fail("POST /public/freight/simulate", 422);
		await page.getByRole("button", { exact: true, name: "Alterar" }).click();
		await page.getByRole("button", { name: /Rua Distante/ }).click();
		await expect(page.getByRole("alert")).toContainText("Ainda não entregamos neste bairro");
		await expect(place(page)).toBeDisabled();
	});

	test("an address without coordinates gets the freight and the refusal of the unit too", async ({
		page,
	}) => {
		const app = await openReview(page, each => {
			each.api.state(storefront).freight.deliveryFee = 800;
			customerOf(each).addresses.push(
				makeAddress({ addressLine: "Rua Distante", id: "far", isDefault: false }),
			);
		});
		await expect(summary(page)).toContainText(money(2800));
		app.api.fail("POST /public/freight/simulate", 422);
		await page.getByRole("button", { exact: true, name: "Alterar" }).click();
		await page.getByRole("button", { name: /Rua Distante/ }).click();
		await expect(page.getByRole("alert")).toContainText("Ainda não entregamos neste bairro");
		await expect(place(page)).toBeDisabled();
	});
});

test.describe("addresses", () => {
	const selector = (page: Page) => page.getByRole("dialog", { name: "Selecionar endereço" });
	const openSelector = (page: Page) => page.getByRole("button", { exact: true, name: "Alterar" }).click();
	const twoAddresses = (app: App) => {
		customerOf(app).addresses.push(
			makeAddress({ addressLine: "Rua do Sol", id: "sun", isDefault: false, neighborhood: "Boa Vista" }),
		);
	};
	const current = (page: Page) => page.locator("section").filter({ hasText: "Endereço de entrega" });

	test("another address is searched and chosen for this order", async ({ page }) => {
		const app = await openReview(page, twoAddresses);
		await openSelector(page);
		const search = selector(page).getByPlaceholder("Buscar endereço");
		await search.fill("lugar nenhum");
		await expect(selector(page)).toContainText("Nenhum endereço encontrado.");
		await search.fill("boa vista");
		await expect(selector(page)).not.toContainText(app.company.address);
		await selector(page)
			.getByRole("button", { name: /Rua do Sol/ })
			.click();
		await expect(selector(page)).toBeHidden();
		await expect(current(page)).toContainText("Rua do Sol");
	});

	test("the list closes in every way", async ({ page }) => {
		await openReview(page);
		await expectCloses(page, () => openSelector(page), selector(page));
	});

	test("a new address is filled from its zip code and used at once", async ({ page }) => {
		const app = await openReview(page);
		await openSelector(page);
		await selector(page).getByRole("button", { name: "Adicionar endereço" }).click();
		const form = page.getByRole("dialog", { name: "Adicionar endereço" });
		await form.getByLabel("CEP").fill("51020000");
		await expect(form.getByLabel("Rua")).toHaveValue("Avenida Boa Viagem");
		await expect(form.getByRole("button", { name: "Salvar endereço" })).toBeDisabled();
		await form.getByRole("textbox", { name: /Número/ }).fill("77");
		await form.getByRole("button", { name: "Salvar endereço" }).click();
		await expect(form).toBeHidden();
		await expect(selector(page)).toBeHidden();
		await expect(current(page)).toContainText("Avenida Boa Viagem, 77");
		expect(app.api.callsTo("POST /customers/me/addresses")[0]?.body).toMatchObject({
			latitude: -8.11,
			number: "77",
			zipCode: "51020000",
		});
		await expect(page).toHaveURL(`${app.origin}/centro/checkout`);

		// The saved customer now lives in the page: a later change must reach it too.
		await openSelector(page);
		await selector(page).getByRole("button", { name: "Editar endereço" }).first().click();
		const edit = page.getByRole("dialog", { name: "Editar endereço" });
		await edit.getByRole("textbox", { name: /Número/ }).fill("88");
		await edit.getByRole("button", { name: "Salvar endereço" }).click();
		await expect(edit).toBeHidden();
		await expect(selector(page)).toContainText("Avenida Boa Viagem, 88");
		const remove = selector(page).getByRole("button", { name: "Excluir endereço" }).first();
		await remove.click();
		await remove.click();
		await expect(selector(page)).not.toContainText("Avenida Boa Viagem");
		await page.keyboard.press("Escape");
		await expect(current(page)).toContainText(app.company.address);
	});

	test("a refused address keeps what was typed", async ({ page }) => {
		const app = await openReview(page, each => {
			customerOf(each).addresses = [];
		});
		app.api.fail("POST /customers/me/addresses", 500);
		await page.getByRole("button", { name: "Adicionar endereço" }).click();
		const form = page.getByRole("dialog", { name: "Adicionar endereço" });
		await form.getByLabel("CEP").fill("51020000");
		await expect(form.getByLabel("Rua")).toHaveValue("Avenida Boa Viagem");
		await form.getByRole("textbox", { name: /Número/ }).fill("77");
		await form.getByRole("button", { name: "Salvar endereço" }).click();
		await expect(alert(page)).toBeVisible();
		await alert(page).getByRole("button", { name: "OK" }).click();
		await expect(form.getByRole("textbox", { name: /Número/ })).toHaveValue("77");
	});

	test("closing a notice leaves the form under it open", async ({ page }) => {
		const app = await openReview(page);
		app.api.fail("POST /customers/me/addresses", 500);
		await openSelector(page);
		await selector(page).getByRole("button", { name: "Adicionar endereço" }).click();
		const form = page.getByRole("dialog", { name: "Adicionar endereço" });
		await form.getByLabel("CEP").fill("51020000");
		await expect(form.getByLabel("Rua")).toHaveValue("Avenida Boa Viagem");
		await form.getByRole("textbox", { name: /Número/ }).fill("77");
		for (const close of [() => page.keyboard.press("Escape"), () => page.goBack()]) {
			await form.getByRole("button", { name: "Salvar endereço" }).click();
			await expect(alert(page)).toBeVisible();
			await close();
			await expect(alert(page)).toBeHidden();
			await expect(form.getByRole("textbox", { name: /Número/ })).toHaveValue("77");
		}
		await page.keyboard.press("Escape");
		await expect(form).toBeHidden();
		await expect(selector(page)).toBeVisible();
	});

	test("removing the address in use picks another one", async ({ page }) => {
		const app = await openReview(page, twoAddresses);
		await openSelector(page);
		const remove = selector(page).getByRole("button", { name: "Excluir endereço" }).first();
		await remove.click();
		await expect(selector(page)).toContainText(app.company.address);
		await remove.click();
		await expect(selector(page)).not.toContainText(app.company.address);
		await page.keyboard.press("Escape");
		await expect(current(page)).toContainText("Rua do Sol");
	});
});

test.describe("identification", () => {
	test("a visitor identifies before the review, and the cart follows the link", async ({ page }) => {
		const app = await openApp(page, { role: "visitor" });
		await seedCart(app);
		await app.goto("/centro/checkout");
		await expect(page.getByRole("heading", { name: "Identificação" })).toBeVisible();
		await page.getByLabel(/Contato/).fill("maria@exemplo.test");
		await page.getByRole("button", { name: "Enviar link de acesso" }).click();
		await expect(page.getByText("Confira seu e-mail!")).toBeVisible();
		const [draft] = Object.entries(app.api.state(customerOrders).drafts);
		expect(draft?.[1]).toMatchObject({ items: [{ id: "item", quantity: 1 }], unitSlug: "centro" });
		expect(app.api.callsTo("POST /auth/request-magic-link")[0]?.body).toMatchObject({
			email: "maria@exemplo.test",
			metadata: { draftId: draft?.[0], unitId: "centro" },
		});
	});

	test("signing in with a password goes on to the review", async ({ page }) => {
		const app = await openApp(page, { role: "visitor" });
		await seedCart(app);
		await app.goto("/centro/checkout");
		await page.getByRole("button", { name: "Entrar com senha" }).click();
		await page.getByLabel(/E-mail/).fill(app.api.state(auth).user.email);
		await page.getByLabel(/Senha/).fill("senha-correta");
		await page.getByRole("button", { name: "Entrar com senha" }).click();
		await expect(place(page)).toBeEnabled();
	});
});

test.describe("payment", () => {
	test("reaching the payment creates no order; an approved card does and shows it", async ({ page }) => {
		const app = await openPayment(page);
		expect(app.api.callsTo("POST /orders")).toEqual([]);
		const pay = page.getByRole("button", { name: /^Pagar/ });
		await expect(pay).toBeDisabled();
		await fillCard(page);
		await expect(pay).toContainText(money(2500));
		await pay.click();
		await expect(page).toHaveURL(/\/orders\/order-new-/);
		await expect(page.getByText("A loja recebeu seu pedido.")).toBeVisible();
		expect(app.api.callsTo("POST /orders")[0]?.body).toMatchObject({
			addressId: "address",
			deliveryMethod: "delivery",
			items: [{ quantity: 1, unitProductId: "item" }],
		});
		expect(app.api.callsTo("POST /payments/card")[0]?.body).toMatchObject({
			card: { expMonth: 8, expYear: 2099, number: "4242424242424242" },
			holderCpf: "52998224725",
			saveCard: false,
		});
		await app.goto("/centro");
		await expect(page.locator(".store-cart-bar")).toBeHidden();
	});

	test("a refused card keeps the data and the same order", async ({ page }) => {
		const app = await openPayment(page, each => {
			each.api.state(payments).cardOutcome = "CARD_DECLINED";
		});
		await fillCard(page);
		await page.getByRole("button", { name: /^Pagar/ }).click();
		await expect(alert(page)).toContainText("O pagamento foi recusado.");
		await alert(page).getByRole("button", { name: "OK" }).click();
		await expect(page.getByLabel("Nome no cartão")).toHaveValue("Maria Silva");
		app.api.state(payments).cardOutcome = "confirmed";
		await page.getByRole("button", { name: /^Pagar/ }).click();
		await expect(page).toHaveURL(/\/orders\/order-new-/);
		expect(app.api.callsTo("POST /orders")).toHaveLength(1);
	});

	test("a notice closes with Esc and with the back button, keeping the payment open", async ({ page }) => {
		const app = await openPayment(page, each => {
			each.api.state(payments).cardOutcome = "CARD_DECLINED";
		});
		await fillCard(page);
		const pay = page.getByRole("button", { name: /^Pagar/ });
		await expectCloses(page, () => pay.click(), alert(page));
		await expect(page.getByLabel("Nome no cartão")).toHaveValue("Maria Silva");
		await expect(page).toHaveURL(`${app.origin}/centro/checkout`);
	});

	test("a card under review waits for the operator: approved", async ({ page }) => {
		const app = await openPayment(page, each => {
			each.api.state(payments).cardOutcome = "processing";
		});
		await fillCard(page);
		await page.getByRole("button", { name: /^Pagar/ }).click();
		await expect(page.getByText("Aguardando confirmação do cartão")).toBeVisible();
		const token = settlePayment(app.api, "confirmed");
		await app.events.emit(`/payments/status/${token}/events`, "payment-status", { status: "confirmed" });
		await expect(page).toHaveURL(/\/orders\/order-new-/);
	});

	test("a card under review waits for the operator: refused", async ({ page }) => {
		const app = await openPayment(page, each => {
			each.api.state(payments).cardOutcome = "processing";
		});
		await fillCard(page);
		await page.getByRole("button", { name: /^Pagar/ }).click();
		await expect(page.getByText("Aguardando confirmação do cartão")).toBeVisible();
		// Without the event, the page still asks for the status.
		settlePayment(app.api, "failed");
		await expect(alert(page)).toContainText("O pagamento foi recusado.", { timeout: 10_000 });
		await alert(page).getByRole("button", { name: "OK" }).click();
		await expect(page.getByLabel("Nome no cartão")).toBeVisible();
	});

	test("a saved card pays without its data; an expired authorization asks for them", async ({ page }) => {
		const app = await openPayment(page, each => {
			Object.assign(each.api.state(payments), {
				cardOutcome: "SAVED_CARD_REAUTH_REQUIRED",
				cards: [makeCard({ nickname: "Pessoal" })],
			});
		});
		await expect(page.getByRole("radio", { name: /Pessoal/ })).toBeChecked();
		await page.getByRole("button", { name: /^Pagar/ }).click();
		await expect(alert(page)).toContainText("Atualize os dados deste cartão para continuar.");
		await alert(page).getByRole("button", { name: "OK" }).click();
		await fillCard(page);
		await page.getByRole("checkbox", { name: "Atualizar este cartão salvo" }).check();
		app.api.state(payments).cardOutcome = "confirmed";
		await page.getByRole("button", { name: /^Pagar/ }).click();
		await expect(page).toHaveURL(/\/orders\/order-new-/);
		const [saved, updated] = app.api.callsTo("POST /payments/card");
		expect(saved?.body).toMatchObject({ savedCardId: "card" });
		expect(saved?.body).not.toHaveProperty("card");
		expect(updated?.body).toMatchObject({ replaceSavedCardId: "card", saveCard: true });
	});

	test("PIX shows the code and confirms by itself", async ({ page }) => {
		const app = await openPayment(page);
		await page.getByRole("button", { exact: true, name: "PIX" }).click();
		await expect(page.getByRole("img", { name: "QR Code PIX" })).toBeVisible();
		await expect(page.getByText(/^00020126-pix-/)).toBeVisible();
		await expect(page.getByText("Aguardando confirmação do pagamento…")).toBeVisible();
		await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
		await page.getByRole("button", { name: "Copiar código PIX" }).click();
		await expect(page.getByRole("button", { name: "Código copiado!" })).toBeVisible();
		expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^00020126-pix-/);
		const token = settlePayment(app.api, "confirmed");
		await app.events.emit(`/payments/status/${token}/events`, "payment-status", { status: "confirmed" });
		await expect(page).toHaveURL(/\/orders\/order-new-/);
		expect(app.api.callsTo("POST /orders")).toHaveLength(1);
	});

	test("a PIX that fails can be asked for again", async ({ page }) => {
		const app = await openPayment(page);
		const recover = app.api.fail("POST /payments/pix", 500);
		await page.getByRole("button", { exact: true, name: "PIX" }).click();
		await expect(alert(page)).toContainText("Não foi possível gerar o PIX.");
		await alert(page).getByRole("button", { name: "OK" }).click();
		recover();
		await page.getByRole("button", { name: "Tentar novamente" }).click();
		await expect(page.getByRole("img", { name: "QR Code PIX" })).toBeVisible();
	});

	test("a price that changed is shown before anything is charged", async ({ page }) => {
		const app = await openPayment(page, each => {
			each.api.state(customerOrders).repricedByCents = 150;
		});
		await fillCard(page);
		await page.getByRole("button", { name: /^Pagar/ }).click();
		await expect(alert(page)).toContainText("O valor do pedido mudou.");
		await alert(page).getByRole("button", { name: "OK" }).click();
		expect(app.api.callsTo("POST /payments/card")).toEqual([]);
		await expect(page.getByRole("button", { name: /^Pagar/ })).toContainText(money(2650));
		await page.getByRole("button", { name: /^Pagar/ }).click();
		await expect(page).toHaveURL(/\/orders\/order-new-/);
	});

	test("a price the provider changes at the charge is reloaded", async ({ page }) => {
		const app = await openPayment(page, each => {
			each.api.state(payments).cardOutcome = "PRICE_CHANGED";
		});
		await fillCard(page);
		app.api.override("GET /orders/{orderId}/track", (_, __, context) => ({
			...context.state(customerOrders).orders[0],
			total: 2700,
		}));
		await page.getByRole("button", { name: /^Pagar/ }).click();
		await expect(alert(page)).toContainText("O valor do pedido mudou.");
		await alert(page).getByRole("button", { name: "OK" }).click();
		await expect(page.getByRole("button", { name: /^Pagar/ })).toContainText(money(2700));
	});

	test("a unit that closed meanwhile refuses the order", async ({ page }) => {
		const app = await openPayment(page);
		app.api.state(units).units[0]!.isOpenNow = false;
		await fillCard(page);
		await page.getByRole("button", { name: /^Pagar/ }).click();
		await expect(alert(page)).toContainText("Esta unidade está fechada no momento.");
		expect(app.api.callsTo("POST /payments/card")).toEqual([]);
	});

	test("without name, CPF and phone the payment asks for them once", async ({ page }) => {
		const app = await openPayment(page, each => {
			each.api.state(auth).user.name = "Maria";
			Object.assign(customerOf(each), { cpf: null, phone: null });
		});
		const next = page.getByRole("button", { name: "Continuar para pagamento" });
		await expect(next).toBeDisabled();
		await page.getByLabel("Nome completo").fill("Maria Silva");
		await page.getByLabel("CPF").fill("11111111111");
		await page.getByLabel("Celular").fill("81911111111");
		await expect(next).toBeDisabled();
		await page.getByLabel("CPF").fill("52998224725");
		const recover = app.api.fail("PATCH /customers/me", 500);
		await next.click();
		await expect(alert(page)).toContainText("Não foi possível salvar seus dados.");
		await alert(page).getByRole("button", { name: "OK" }).click();
		await expect(page.getByLabel("Nome completo")).toHaveValue("Maria Silva");
		recover();
		await next.click();
		await expect(page.getByLabel("Nome no cartão")).toBeVisible();
		expect(customerOf(app)).toMatchObject({ cpf: "52998224725", phone: "5581911111111" });
	});

	test("an order of zero needs no payment", async ({ page }) => {
		const app = await openReview(page, each => {
			each.api.state(units).units[0]!.deliveryFee = 0;
			each.api.state(storefront).freight.deliveryFee = 0;
			each.api.state(storefront).coupons.GRATIS = {
				couponId: "coupon",
				discountCents: 2000,
				type: "percent",
				value: 100,
			};
		});
		await page.getByPlaceholder("PROMO10").fill("gratis");
		await page.getByRole("button", { exact: true, name: "Aplicar" }).click();
		await expect(summary(page)).toContainText(/TotalR\$\s0,00/);
		await place(page).click();
		await expect(page).toHaveURL(/\/orders\/order-new-/);
		await expect(page.getByText("A loja recebeu seu pedido.")).toBeVisible();
		expect(app.api.callsTo("POST /orders")[0]?.body).toMatchObject({ couponCode: "GRATIS" });
	});
});

test("the thank-you page needs an order and leads to its review", async ({ page }) => {
	const app = await openApp(page);
	app.api.state(customerOrders).orders[0]!.status = "entregue";
	await app.goto("/centro/checkout/thank-you?orderId=order");
	await expect(page.getByRole("heading", { name: "Obrigado pelo seu pedido!" })).toBeVisible();
	await page.getByRole("link", { name: "Avaliar pedido" }).click();
	await expect(page).toHaveURL(`${app.origin}/centro/rate?orderId=order`);
	await app.goto("/centro/checkout/thank-you");
	await expect(page).toHaveURL(`${app.origin}/centro`);
});
