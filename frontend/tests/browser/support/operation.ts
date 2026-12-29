import type { Locator } from "@playwright/test";
import type { GetStaff200 } from "@/lib/api/generated/api";
import type { Wire } from "./api/domain";
import type { App } from "./app";
import { expect } from "./app";
import { createdAt } from "./company";

type Member = Wire<GetStaff200[number]>;

const member = (id: string, name: string, role: string, unitIds: string[]): Member => ({
	createdAt,
	email: `${id}@equipe.test`,
	id,
	name,
	role,
	unitIds,
});

/** The people an order can be given to. Only the two listings the pickers read, answered for this test. */
export function staffPickers(app: App, { cooks = true, couriers = true } = {}) {
	const here = [app.unitId()];
	const ofUnit = (members: Member[], unit: string | null) =>
		members.filter(each => !unit || each.unitIds.includes(unit));
	const kitchen = cooks ? [member("cook", "Clara Cozinha", "kitchen", here)] : [];
	const riders = couriers
		? [
				member("courier", "Carlos Entrega", "courier", here),
				member("elsewhere", "Outro Bairro", "courier", ["another-unit"]),
			]
		: [];
	app.api.override("GET /staff", ({ query }) =>
		ofUnit([...kitchen, member("clerk", "Ana Balcão", "attendant", here)], query.get("unitId")),
	);
	app.api.override("GET /staff/couriers", ({ query }) => ofUnit(riders, query.get("unitId")));
}

/** Presses a control from the keyboard once it is enabled: a disabled one would ignore the key without a word. */
export async function press(control: Locator) {
	await expect(control).toBeEnabled();
	await control.press("Enter");
}

/** The warning of a refused action: reads it and dismisses it. */
export async function dismissAlert({ page }: App, message: string | RegExp) {
	const alert = page.getByRole("dialog").filter({ hasText: message });
	await expect(alert).toBeVisible();
	await press(alert.getByRole("button", { name: "OK" }));
	await expect(alert).toBeHidden();
}

/** Picks an option of a select: the closed field is found by its name. */
export async function choose({ page }: App, field: string, option: string) {
	await press(page.getByRole("button", { exact: true, name: field }));
	await page.getByRole("option", { exact: true, name: option }).click();
}

/** Opens a modal and closes it by its button, with Esc and with the browser's back. Leaves it closed. */
export async function closesEveryWay(
	{ page }: App,
	title: string | RegExp,
	open: () => Promise<void>,
	button: string,
) {
	const dialog = page.getByRole("dialog", { name: title });
	const address = page.url();
	const ways = [
		() => press(dialog.getByRole("button", { exact: true, name: button })),
		() => page.keyboard.press("Escape"),
		() => page.goBack(),
	];
	for (const close of ways) {
		await open();
		await expect(dialog).toBeVisible();
		// A dialog that has just been drawn takes the keyboard only when it receives the focus.
		await expect.poll(() => dialog.evaluate(node => node.contains(document.activeElement))).toBe(true);
		await close();
		await expect(dialog).toBeHidden();
		await expect(page).toHaveURL(address);
	}
}
