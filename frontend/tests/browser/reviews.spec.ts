import staffReviews, { makeProductReview, makeUnitReview } from "./support/api/domains/staff-reviews";
import { expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";

covers({ screens: ["/admin/reviews"] });

test("reviews of the store and of the products, with the average and the search", async ({ page }) => {
	const app = await openApp(page, { role: "manager" });
	const { company } = app;
	const here = app.unitId();
	Object.assign(app.api.state(staffReviews), {
		products: [
			{ review: makeProductReview(company), unitId: here },
			{
				review: makeProductReview(company, {
					customerName: "João Souza",
					id: "b",
					productTitle: "Café",
					rating: 2,
				}),
				unitId: here,
			},
		],
		units: [
			{ review: makeUnitReview(company), unitId: here },
			{
				review: makeUnitReview(company, { comment: null, customerName: "João Souza", id: "b", rating: 2 }),
				unitId: here,
			},
			{ review: makeUnitReview(company, { customerName: "Outra Loja", id: "c" }), unitId: "another-unit" },
		],
	});
	await app.goto("/admin/reviews");
	await expect(page.getByRole("row", { name: /João Souza/ })).toContainText("⭐⭐☆☆☆—");
	await expect(page.getByRole("row", { name: /Maria Silva/ })).toContainText("⭐⭐⭐⭐⭐Chegou quentinho");
	await expect(page.getByRole("row", { name: /Outra Loja/ })).toBeHidden();
	await expect(page.getByText("Avaliação média:")).toContainText("3.5 / 5");
	const search = page.getByLabel("Buscar avaliações");
	await search.fill("joão");
	await expect(page.getByRole("row", { name: /Maria Silva/ })).toBeHidden();
	await search.fill("ninguém");
	await expect(page.getByText("Nenhuma avaliação ainda.")).toBeVisible();

	await page.getByRole("link", { exact: true, name: "Produtos" }).last().press("Enter");
	await expect(page).toHaveURL(/tab=products/);
	await expect(page.getByRole("row", { name: /Bolo de rolo/ })).toContainText("Massa fofinha");
	await search.fill("café");
	await expect(page.getByRole("row", { name: /Bolo de rolo/ })).toBeHidden();
	await expect(page.getByRole("row", { name: /Café/ })).toBeVisible();
	await page.goBack();
	await expect(page.getByRole("row", { name: /Chegou quentinho/ })).toBeVisible();
});

for (const { empty, error, key, tab } of [
	{
		empty: "Nenhuma avaliação ainda.",
		error: "Não foi possível carregar as avaliações.",
		key: "GET /reviews",
		tab: "units",
	},
	{
		empty: "Nenhuma avaliação de produto ainda.",
		error: "Não foi possível carregar as avaliações de produtos.",
		key: "GET /product-reviews",
		tab: "products",
	},
])
	test(`loading, empty and failure of the reviews of ${tab}`, async ({ page }) => {
		const app = await openApp(page, { role: "owner" });
		Object.assign(app.api.state(staffReviews), { products: [], units: [] });
		const release = app.api.hold(key);
		await app.goto(`/admin/reviews?tab=${tab}`);
		await expect(page.getByLabel("Buscar avaliações")).toBeVisible();
		await expect(page.getByText(empty)).toBeHidden();
		release();
		await expect(page.getByText(empty)).toBeVisible();
		await expect(page.getByText("Avaliação média")).toBeHidden();
		app.api.fail(key, 500);
		await page.reload();
		await expect(page.getByText(error)).toBeVisible({ timeout: 15_000 });
	});

test("an attendant is sent back to the orders", async ({ page }) => {
	const app = await openApp(page, { role: "attendant" });
	await app.goto("/admin/reviews");
	await expect(page).toHaveURL(/\/admin\/orders\/?$/);
	expect(app.api.callsTo("GET /reviews")).toEqual([]);
});
