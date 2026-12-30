import type { Page } from "@playwright/test";
import storefront, {
	type MenuItem,
	makeMenuItem,
	makeOption,
	makeOptionGroup,
} from "./support/api/domains/public";
import units from "./support/api/domains/units";
import { type App, expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import { expectCloses, money, seedCart, setMenu, toast } from "./support/store";

covers({
	modals: ["CartModal", "OptionImagePreviewModal", "ProductDetailsModal", "StoreHoursModal"],
	screens: ["/$unitId", "/$unitId/cardapio"],
});

const juice = makeMenuItem({
	cashbackPercent: 5,
	description: "Gelado",
	fromPriceCents: 1000,
	id: "suco",
	priceCents: 1000,
	productId: "p-suco",
	regularPriceCents: 1000,
	title: "Suco de uva",
});

/** Size is mandatory, extras take up to two, and syrups repeat up to three. */
const acai = (app: App): MenuItem =>
	makeMenuItem({
		fromPriceCents: 1500,
		id: "acai",
		optionGroups: [
			makeOptionGroup("Tamanho", {
				options: [makeOption("300 ml"), makeOption("500 ml", { priceDeltaCents: 500 })],
				required: true,
			}),
			makeOptionGroup("Extras", {
				maxSelect: 2,
				options: [
					makeOption("Granola", {
						imageUrl: `https://cdn.${app.company.domain}/granola.svg`,
						priceDeltaCents: 200,
					}),
					makeOption("Banana", { priceDeltaCents: 100 }),
					makeOption("Paçoca", { priceDeltaCents: 150 }),
				],
			}),
			makeOptionGroup("Caldas", {
				allowRepeatSelection: true,
				maxSelect: 3,
				options: [makeOption("Morango", { priceDeltaCents: 50 })],
			}),
		],
		priceCents: 1500,
		productId: "p-acai",
		regularPriceCents: 1500,
		title: "Açaí",
	});

const card = (page: Page, title: string) =>
	page.locator(".menu-section").getByRole("button", { name: title });
const cartButton = (page: Page) => page.locator(".store-cart-bar").getByRole("button");
const cartOf = (page: Page) => page.getByRole("dialog", { name: "Seu carrinho" });
const addButton = (page: Page) => page.getByRole("dialog").getByRole("button", { name: /Adicionar/ });

test.describe("menu", () => {
	test("searches products and says when nothing matches", async ({ page }) => {
		const app = await openApp(page);
		setMenu(app, makeMenuItem({ title: "Bolo" }), juice);
		await app.goto("/centro");
		await expect(card(page, "Bolo")).toBeVisible();
		const search = page.getByRole("textbox", { name: "Buscar no cardápio" });
		await search.fill("gelado");
		await expect(card(page, "Bolo")).toBeHidden();
		await expect(card(page, "Suco de uva")).toBeVisible();
		await search.fill("pizza");
		await expect(page.getByText("Nenhum produto corresponde à sua busca.")).toBeVisible();
	});

	test("lists the categories with their products, prices, discounts and best sellers", async ({ page }) => {
		const app = await openApp(page);
		app.api.state(storefront).menu = [
			{
				categoryId: "bolos",
				categoryName: "Bolos",
				items: [makeMenuItem({ popularity: 9, priceCents: 2000, regularPriceCents: 2500, title: "Bolo" })],
			},
			{ categoryId: "sucos", categoryName: "Sucos", items: [juice] },
		];
		await app.goto("/centro");
		await expect(page.locator(".menu-section").filter({ hasText: "Bolos" })).toContainText("-20%");
		await expect(card(page, "Bolo")).toContainText(money(2500));
		await expect(card(page, "Bolo")).toContainText(money(2000));
		await expect(card(page, "Suco de uva")).toContainText("5%");
		const best = page
			.locator("section")
			.filter({ has: page.getByRole("heading", { name: "Os mais pedidos" }) });
		await expect(best.getByRole("button")).toHaveCount(1);
		await expect(best.getByRole("button", { name: "Bolo" })).toBeVisible();
	});

	test("an empty menu, a loading one and one the API refuses", async ({ page }) => {
		const app = await openApp(page);
		app.api.state(storefront).menu = [];
		await app.goto("/centro");
		await expect(page.getByText("Esta unidade ainda não tem produtos.")).toBeVisible();

		const release = app.api.hold("GET /public/units/{unitSlug}/menu");
		app.api.fail("GET /public/units/{unitSlug}/menu", 500);
		await page.reload();
		await expect(page.locator(".animate-pulse").first()).toBeVisible();
		release();
		await expect(page.getByText("Não foi possível carregar o cardápio.")).toBeVisible({ timeout: 15_000 });
	});

	test("a unit that does not exist or stopped working is not available", async ({ page }) => {
		const app = await openApp(page, { units: ["centro", "praia"] });
		app.api.state(units).units[1]!.active = false;
		for (const slug of ["praia", "inventada"]) {
			await app.goto(`/${slug}`);
			await expect(page.getByText("Esta unidade não está disponível.")).toBeVisible({ timeout: 15_000 });
		}
	});

	test("the customer changes unit from the header", async ({ page }) => {
		const app = await openApp(page, { units: ["centro", "praia"] });
		app.api.state(storefront).menus.praia = [{ categoryId: "c", categoryName: "Praia", items: [juice] }];
		await app.goto("/centro");
		await expect(card(page, app.company.product)).toBeVisible();
		await page.locator("header").getByRole("link", { name: app.company.unit }).click();
		await page.getByRole("link", { name: /Praia/ }).click();
		await expect(page).toHaveURL(`${app.origin}/praia`);
		await expect(card(page, "Suco de uva")).toBeVisible();
		await expect(card(page, app.company.product)).toBeHidden();
	});

	test("a delivery method chosen here is kept", async ({ page }) => {
		const app = await openApp(page);
		await app.goto("/centro");
		const pickup = page.locator(".delivery-method-selector").getByRole("button", { name: "Retirada" });
		await pickup.click();
		await expect(toast(page, "Modalidade alterada para Retirada.")).toBeVisible();
		await page.reload();
		await expect(pickup).toHaveAttribute("aria-pressed", "true");
	});

	test("a closed unit still shows its menu, marked as closed", async ({ page }) => {
		const app = await openApp(page);
		app.api.state(units).units[0]!.isOpenNow = false;
		await app.goto("/centro");
		await expect(page.locator(".unit-store-header")).toContainText("Fechado");
		await expect(card(page, app.company.product)).toBeVisible();
	});
});

test.describe("menu only", () => {
	const fee = {
		applicationScope: "product",
		displayMode: "embedded",
		fixedValue: 100,
		id: "fee",
		name: "Serviço",
		percentageValue: 0,
	};

	test("the printed address opens the menu without buying and without fees", async ({ page }) => {
		const app = await openApp(page);
		setMenu(app, { ...acai(app), productFees: [fee] });
		await seedCart(app);
		await app.goto("/centro/cardapio");
		await expect(page).toHaveURL(`${app.origin}/centro?menuOnly=true&taxes=false`);
		await expect(card(page, "Açaí")).toContainText(money(1500));
		await expect(cartButton(page)).toBeHidden();
		await expect(page.locator("header").getByRole("button", { name: "Entrar" })).toBeHidden();

		await card(page, "Açaí").click();
		const dialog = page.getByRole("dialog", { name: "Açaí" });
		await expect(dialog).toContainText("300 ml");
		await expect(dialog.getByRole("button", { name: /Adicionar/ })).toBeHidden();
		await expect(dialog.getByRole("checkbox")).toHaveCount(0);
	});

	test("with fees asked for, the prices include them", async ({ page }) => {
		const app = await openApp(page);
		setMenu(app, { ...acai(app), productFees: [fee] });
		await app.goto("/centro?menuOnly=true&taxes=true");
		await expect(card(page, "Açaí")).toContainText(money(1600));
	});
});

test.describe("product details", () => {
	test("a mandatory choice blocks the purchase and each limit is respected", async ({ page }) => {
		const app = await openApp(page);
		setMenu(app, acai(app));
		await app.goto("/centro");
		await card(page, "Açaí").click();
		const dialog = page.getByRole("dialog", { name: "Açaí" });
		await expect(dialog).toContainText("Obrigatório");
		await expect(addButton(page)).toBeDisabled();

		await dialog
			.getByRole("checkbox", { name: /500 ml/ })
			.first()
			.press("Enter");
		await expect(addButton(page)).toBeEnabled();
		await expect(addButton(page)).toContainText(money(2000));

		const extra = (name: string) => dialog.locator("[role=checkbox]").filter({ hasText: name });
		await extra("Granola").press("Enter");
		await expect(addButton(page)).toContainText(money(2200));
		await extra("Banana").press("Enter");
		await expect(addButton(page)).toContainText(money(2300));
		await expect(dialog).toContainText("2 de 2 selecionadas");
		await expect(dialog.locator("[aria-disabled=true]")).toHaveText([/Paçoca/]);

		const syrup = dialog.locator("[role=button]").filter({ hasText: "Morango" });
		for (let picked = 0; picked < 5; picked++) await syrup.press("Enter");
		await expect(dialog).toContainText("3 de 3 selecionadas");
		await expect(addButton(page)).toContainText(money(2450));
	});

	test("options, note and quantity go to the cart together", async ({ page }) => {
		const app = await openApp(page);
		setMenu(app, acai(app));
		await app.goto("/centro");
		await card(page, "Açaí").click();
		const dialog = page.getByRole("dialog", { name: "Açaí" });
		await dialog.locator("[role=checkbox]").filter({ hasText: "300 ml" }).press("Enter");
		await dialog.getByLabel("Observações").fill("sem gelo");
		await dialog.getByRole("button", { exact: true, name: "+" }).last().click();
		await expect(addButton(page)).toContainText(money(3000));
		// The note reaches the product a moment after the last key.
		await expect(page).toHaveURL(/note=sem/);
		await addButton(page).click();
		await expect(dialog).toBeHidden();
		await expect(toast(page, "Produto adicionado ao carrinho!")).toBeVisible();

		await cartButton(page).click();
		await expect(cartOf(page)).toContainText("Tamanho: 300 ml");
		await expect(cartOf(page).getByPlaceholder("Observações (ex: sem cebola)")).toHaveValue("sem gelo");
		await expect(cartOf(page)).toContainText(money(3000));
	});

	test("it closes in every way and keeps the choices in the address", async ({ page }) => {
		const app = await openApp(page);
		setMenu(app, acai(app));
		await app.goto("/centro");
		const dialog = page.getByRole("dialog", { name: "Açaí" });
		await expectCloses(page, () => card(page, "Açaí").click(), dialog);

		await card(page, "Açaí").click();
		await dialog.locator("[role=checkbox]").filter({ hasText: "500 ml" }).press("Enter");
		await expect(page).toHaveURL(/options=/);
		await page.reload();
		await expect(addButton(page)).toContainText(money(2000));
	});

	test("a link straight to a product closes to the menu, without leaving the store", async ({ page }) => {
		const app = await openApp(page);
		await app.goto("/centro?product=item");
		const dialog = page.getByRole("dialog", { name: app.company.product });
		await expect(dialog).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
		await expect(page).toHaveURL(`${app.origin}/centro`);
	});

	test("the photo of an option opens over the product and closes back to it", async ({ page }) => {
		const app = await openApp(page);
		setMenu(app, acai(app));
		await app.goto("/centro?product=acai");
		const dialog = page.getByRole("dialog", { name: "Açaí" });
		const preview = page.getByRole("dialog", { name: "Granola" });
		const open = () => page.getByRole("button", { name: "Ampliar imagem de Granola" }).press("Enter");
		await expectCloses(page, open, preview);
		await expect(dialog).toBeVisible();
		await expect(dialog.locator("[role=checkbox]").filter({ hasText: "Granola" })).toHaveAttribute(
			"aria-checked",
			"false",
		);
	});
});

test.describe("cart", () => {
	test("quantities, removal and clearing change the total, and it survives a reload", async ({ page }) => {
		const app = await openApp(page);
		setMenu(app, makeMenuItem({ title: "Bolo" }), juice);
		await seedCart(app, [{ item: makeMenuItem({ title: "Bolo" }) }, { item: juice }]);
		await app.goto("/centro");
		await expect(cartButton(page)).toContainText(money(3000));
		await cartButton(page).click();
		const cart = cartOf(page);
		await cart.getByRole("button", { exact: true, name: "+" }).first().click();
		await expect(cart).toContainText(money(5000));
		await expect(cart).toContainText(money(500));
		await cart.getByRole("button", { exact: true, name: "Remover" }).last().click();
		await expect(cart).toContainText(money(4000));
		await page.reload();
		await expect(cartButton(page)).toContainText(money(4000));

		await cartButton(page).click();
		await cart.getByRole("button", { name: "Limpar carrinho" }).click();
		await expect(cart).toContainText(money(4000));
		await cart.getByRole("button", { name: "Limpar carrinho" }).click();
		await expect(cart).toBeHidden();
		await expect(cartButton(page)).toBeHidden();
	});

	test("a suggestion without options is added at once; one with options opens the product", async ({
		page,
	}) => {
		const app = await openApp(page);
		setMenu(app, makeMenuItem({ title: "Bolo" }), acai(app), juice);
		await seedCart(app, [{ item: makeMenuItem({ title: "Bolo" }) }]);
		await app.goto("/centro");
		await cartButton(page).click();
		const cart = cartOf(page);
		const suggestions = cart.locator("section").filter({ hasText: "Você também pode gostar" });
		// Cashback first, then the order of the menu.
		await expect(suggestions.locator("p")).toHaveText(["Suco de uva", "Açaí"]);
		await suggestions.getByRole("button", { name: "Adicionar" }).first().click();
		await expect(suggestions.locator("p")).toHaveText(["Açaí"]);
		await expect(cart).toContainText(money(3000));

		await suggestions.getByRole("button", { name: "Adicionar" }).click();
		const product = page.getByRole("dialog", { name: "Açaí" });
		await product.locator("[role=checkbox]").filter({ hasText: "300 ml" }).press("Enter");
		await product.getByRole("button", { name: /Adicionar/ }).click();
		await expect(product).toBeHidden();
		await expect(cart).toContainText(money(4500));
	});

	test("editing a line replaces its options", async ({ page }) => {
		const app = await openApp(page);
		setMenu(app, acai(app));
		await app.goto("/centro?product=acai");
		const product = page.getByRole("dialog", { name: "Açaí" });
		await product.locator("[role=checkbox]").filter({ hasText: "300 ml" }).press("Enter");
		await addButton(page).click();
		await cartButton(page).click();
		await cartOf(page).getByRole("button", { name: "Editar" }).click();
		// The finished group is collapsed.
		await product.getByRole("button", { name: "Expandir: Tamanho" }).press("Enter");
		await product.locator("[role=checkbox]").filter({ hasText: "500 ml" }).press("Enter");
		await product.getByRole("button", { name: /Adicionar/ }).click();
		await expect(product).toBeHidden();
		await expect(cartOf(page)).toContainText("Tamanho: 500 ml");
		await expect(cartOf(page)).not.toContainText("300 ml");
		await expect(cartOf(page)).toContainText(money(2000));
	});

	test("below the minimum the order is blocked, except for pickup", async ({ page }) => {
		const app = await openApp(page);
		app.api.state(units).units[0]!.minOrderCents = 3000;
		await seedCart(app);
		await app.goto("/centro");
		await cartButton(page).click();
		const finish = cartOf(page).getByRole("button", { name: "Finalizar pedido" });
		await expect(cartOf(page)).toContainText(/Faltam R\$\s10,00 para o pedido mínimo/);
		await expect(finish).toBeDisabled();
		await cartOf(page).getByRole("button", { exact: true, name: "+" }).click();
		await expect(finish).toBeEnabled();
		await cartOf(page).getByRole("button", { exact: true, name: "−" }).click();
		await expect(finish).toBeDisabled();
		await page.keyboard.press("Escape");
		await page.locator(".delivery-method-selector").getByRole("button", { name: "Retirada" }).click();
		await cartButton(page).click();
		await expect(finish).toBeEnabled();
		await finish.click();
		await expect(page).toHaveURL(`${app.origin}/centro/checkout`);
	});

	test("it closes in every way, and each unit keeps its own cart", async ({ page }) => {
		const app = await openApp(page, { units: ["centro", "praia"] });
		const bolo = makeMenuItem({ id: "bolo", priceCents: 2000, productId: "p-bolo", title: "Bolo" });
		setMenu(app, bolo, juice);
		await seedCart(app, [{ item: bolo }]);
		await app.goto("/centro");
		await expect(cartButton(page)).toContainText(money(2000));
		await expectCloses(page, () => cartButton(page).click(), cartOf(page));

		await app.goto("/praia");
		await expect(card(page, app.company.product)).toBeVisible();
		await expect(cartButton(page)).toBeHidden();
		await card(page, "Suco de uva").click();
		await addButton(page).click();
		await expect(cartButton(page)).toContainText(money(1000));
		await app.goto("/centro");
		await expect(cartButton(page)).toContainText(money(2000));
		await app.goto("/praia");
		await expect(cartButton(page)).toContainText(money(1000));
	});
});

test("the opening hours of the week open and close", async ({ page }) => {
	const app = await openApp(page);
	app.api.state(storefront).unitChanges.centro = {
		hours: [
			{ closed: false, closesAt: "22:00", opensAt: "10:00", weekday: 1 },
			{ closed: true, closesAt: "22:00", opensAt: "10:00", weekday: 2 },
		],
	};
	await app.goto("/centro");
	const dialog = page.getByRole("dialog", { name: "Horários de funcionamento" });
	const open = () => page.getByRole("button", { name: /Funcionamento/ }).click();
	await open();
	await expect(dialog.getByRole("listitem")).toHaveText([
		"DomingoFechado",
		"Segunda-feira10:00–22:00",
		"Terça-feiraFechado",
		"Quarta-feiraFechado",
		"Quinta-feiraFechado",
		"Sexta-feiraFechado",
		"SábadoFechado",
	]);
	await page.keyboard.press("Escape");
	await expectCloses(page, open, dialog);
});

test("the reviews of the unit open, and say when they cannot be loaded", async ({ page }) => {
	const app = await openApp(page);
	const state = app.api.state(storefront);
	state.unitChanges.centro = { ratingAverage: 4, ratingCount: 1 };
	state.reviews[app.unitId()] = [
		{
			comment: "Chegou quente",
			companyId: "company",
			createdAt: "2026-01-01T12:00:00.000Z",
			customerId: "customer",
			customerName: "João",
			id: "review",
			orderId: "order",
			rating: 4,
			updatedAt: "2026-01-01T12:00:00.000Z",
		},
	];
	await app.goto("/centro");
	const dialog = page.getByRole("dialog", { name: "Avaliações" });
	const open = () =>
		page
			.locator(".unit-store-header")
			.getByRole("button", { name: /avaliaç/ })
			.click();
	await expectCloses(page, open, dialog);
	await open();
	await expect(dialog).toContainText("João");
	await expect(dialog).toContainText("Chegou quente");

	app.api.fail("GET /public/reviews", 500);
	await app.goto("/centro");
	await open();
	await expect(dialog).toContainText("Não foi possível carregar as avaliações.", { timeout: 15_000 });
});

test("a unit whose reviews were removed says there are none", async ({ page }) => {
	const app = await openApp(page);
	// The rating comes with the unit and the reviews from another answer: they can disagree for a while.
	app.api.state(storefront).unitChanges.centro = { ratingAverage: 4, ratingCount: 1 };
	await app.goto("/centro");
	await page
		.locator(".unit-store-header")
		.getByRole("button", { name: /avaliaç/ })
		.click();
	await expect(page.getByRole("dialog", { name: "Avaliações" })).toContainText("Nenhuma avaliação ainda.");
});
