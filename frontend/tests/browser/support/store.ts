import { expect, type Locator, type Page } from "@playwright/test";
import customers from "./api/domains/customers";
import storefront, { type MenuItem, makeMenuItem } from "./api/domains/public";
import type { App } from "./app";

export { makeMenuItem };

/** Replaces the menu of every unit by one category. */
export function setMenu(app: App, ...items: MenuItem[]) {
	app.api.state(storefront).menu = [{ categoryId: "category", categoryName: "Destaques", items }];
}

/** Puts products in the saved cart before the page loads, once: what the page does with it later is kept. */
export async function seedCart(
	app: App,
	lines?: { item: MenuItem; quantity?: number }[],
	unitSlug = "centro",
) {
	const cart = lines ?? [{ item: app.api.state(storefront).menu[0]!.items[0]! }];
	await app.page.addInitScript(
		([items, unitId]) => {
			if (sessionStorage.getItem("cart-seeded")) return;
			sessionStorage.setItem("cart-seeded", "yes");
			const state = {
				carts: { [unitId]: { checkoutIdempotencyKey: null, checkoutTracked: false, items } },
			};
			localStorage.setItem("cart", JSON.stringify({ state, version: 1 }));
		},
		[
			cart.map(({ item, quantity = 1 }) => ({
				id: item.id,
				imageUrl: item.imageUrl,
				lineKey: item.id,
				note: "",
				options: [],
				priceCents: item.priceCents,
				productFees: [],
				productId: item.productId,
				quantity,
				title: item.title,
			})),
			app.unitId(unitSlug),
		] as const,
	);
}

/** The saved customer, for scenarios that already have one. */
export const customerOf = (app: App) => app.api.state(customers).customer!;

/** Values written as the store does: "R$ 25,00", whatever the space between them. */
export const money = (cents: number) =>
	new RegExp(
		`R\\$\\s${(cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 }).replace(".", "\\.")}`,
	);

/** A message that appears for a moment. */
export const toast = (page: Page, text: string) => page.locator(".Toastify").getByText(text).first();

/** A modal closes with its button, with Esc and with the back button of the browser, leaving the page where it was. */
export async function expectCloses(page: Page, open: () => Promise<void>, dialog: Locator) {
	const url = page.url().split("?")[0];
	for (const close of [
		() => dialog.getByRole("button", { name: "Fechar" }).click(),
		() => page.keyboard.press("Escape"),
		() => page.goBack(),
	]) {
		await expect(dialog).toBeHidden();
		await open();
		await expect(dialog).toBeVisible();
		await close();
		await expect(dialog).toBeHidden();
		expect(page.url().split("?")[0]).toBe(url);
	}
}
