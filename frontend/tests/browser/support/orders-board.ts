import type { App } from "./app";
import { expect } from "./app";
import { press } from "./operation";

/** The visible card of an order: the board on a computer, the compact list on a phone. */
export const orderCard = ({ page }: App, number: number) =>
	page.locator("article").filter({ hasText: `#${number}`, visible: true });

/** The column (computer) or section (phone) of a status, opened when it starts closed. */
export async function boardColumn({ page }: App, title: string) {
	const column = page.locator("section").filter({
		has: page.locator("header, button[aria-expanded]").filter({ hasText: title }),
		visible: true,
	});
	await expect(column).toHaveCount(1);
	const toggle = column.locator("button[aria-expanded=false]");
	if (await toggle.count()) await press(toggle.first());
	return column;
}

export async function expectInColumn(app: App, number: number, title: string) {
	await expect(
		(await boardColumn(app, title)).locator("article").filter({ hasText: `#${number}` }),
	).toBeVisible();
}

export async function openStatusModal(app: App, number = 42) {
	await press(orderCard(app, number).getByRole("button", { name: "Atualizar status" }));
	return app.page.getByRole("dialog", { name: "Atualizar status do pedido" });
}

/** Drags a card to a column with the mouse, in steps, as the sensor needs some distance to start. */
export async function dragTo(app: App, number: number, title: string) {
	const { page } = app;
	// While a dialog leaves the screen, the page still ignores the mouse.
	await expect(page.locator("body")).not.toHaveCSS("pointer-events", "none");
	// A card dropped before slides back to its column: measured on the way, the mouse would press an empty spot.
	await expect(orderCard(app, number)).toHaveCSS("transform", "none");
	const from = (await orderCard(app, number).boundingBox())!;
	const to = (await (await boardColumn(app, title)).boundingBox())!;
	await page.mouse.move(from.x + 40, from.y + 12);
	await page.mouse.down();
	await page.mouse.move(from.x + 60, from.y + 20, { steps: 3 });
	await page.mouse.move(to.x + to.width / 2, to.y + 80, { steps: 12 });
	await page.mouse.up();
	// dnd-kit swallows every click of the page for 50 ms after a drop, which would eat the Enter on a dialog the drop
	// opened. Wait until a click gets through again.
	await page.evaluate(
		() =>
			new Promise<void>(resolve => {
				const probe = () => {
					let through = false;
					const listener = () => {
						through = true;
					};
					document.documentElement.addEventListener("click", listener);
					document.documentElement.dispatchEvent(
						new MouseEvent("click", { bubbles: true, cancelable: true }),
					);
					document.documentElement.removeEventListener("click", listener);
					if (through) resolve();
					else setTimeout(probe, 5);
				};
				probe();
			}),
	);
}
