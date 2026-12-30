import deliveries, { type Delivery, makeDelivery } from "./support/api/domains/deliveries";
import { type App, expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import { dismissAlert, press } from "./support/operation";

covers({ modals: ["FailureReasonModal"], screens: ["/courier"] });

const card = ({ page }: App, customer: string) =>
	page.getByText(customer, { exact: true }).locator("xpath=ancestor::div[contains(@class,'rounded-lg')][1]");

const withOrder = (delivery: Delivery, order: Partial<Delivery["order"]>): Delivery => ({
	...delivery,
	order: { ...delivery.order, ...order },
});

test("a delivery goes from accepted to delivered and ends in the history", async ({ page }) => {
	const app = await openApp(page, { role: "courier" });
	await app.goto("/courier");
	const delivery = card(app, "Maria Silva");
	for (const text of [
		"Atribuída",
		app.company.unit,
		"Rua das Flores, 77 — Apto 2",
		"Boa Vista, Recife - PE · CEP 50050000",
		"2× Bolo de rolo",
		"R$ 45,00",
	])
		await expect(delivery).toContainText(text);
	await expect(delivery.getByRole("link", { name: "Navegar" })).toBeHidden();

	await press(delivery.getByRole("button", { name: "Aceitar" }));
	await expect(delivery).toContainText("Aceita");
	await press(delivery.getByRole("button", { name: "Iniciar rota" }));
	await expect(delivery).toContainText("A caminho");
	await expect(delivery.getByRole("link", { name: "Navegar" })).toHaveAttribute(
		"href",
		/google\.com\/maps.*Rua%20das%20Flores%2C%2077/,
	);
	await press(delivery.getByRole("button", { name: "Marcar como entregue" }));
	await expect(page.getByRole("heading", { name: "Histórico de entregas" })).toBeVisible();
	await expect(page.getByText("Nenhuma entrega atribuída a você.")).toBeVisible();
	await expect(delivery.getByRole("button")).toHaveCount(0);
	expect(app.api.callsTo("PATCH /deliveries/{deliveryId}/status").map(call => call.body.status)).toEqual([
		"aceita",
		"a_caminho",
		"entregue",
	]);
});

for (const { action, from, to } of [{ action: "Recusar", from: "atribuida", to: "Recusada" }])
	test(`"${action}" needs a second press`, async ({ page }) => {
		const app = await openApp(page, { role: "courier" });
		app.api.state(deliveries).deliveries = [makeDelivery(app.company, { status: from })];
		await app.goto("/courier");
		const delivery = card(app, "Maria Silva");
		await press(delivery.getByRole("button", { name: action }));
		await expect(delivery.getByText("Confirmar", { exact: true })).toBeVisible();
		expect(app.api.callsTo("PATCH /deliveries/{deliveryId}/status")).toEqual([]);
		await press(delivery.getByRole("button", { name: action }));
		await expect(delivery).toContainText(to);
		await expect(page.getByRole("heading", { name: "Histórico de entregas" })).toBeVisible();
	});

test("marking a delivery as failed asks for the reason first", async ({ page }) => {
	const app = await openApp(page, { role: "courier" });
	app.api.state(deliveries).deliveries = [makeDelivery(app.company, { status: "a_caminho" })];
	await app.goto("/courier");
	const delivery = card(app, "Maria Silva");
	await press(delivery.getByRole("button", { name: "Marcar como falhou" }));
	const modal = page.getByRole("dialog", { name: "Motivo da falha" });
	await expect(modal).toBeVisible();
	const confirm = modal.getByRole("button", { name: "Confirmar falha" });
	await expect(confirm).toBeDisabled();
	await modal.getByLabel("Motivo").fill("Cliente ausente");
	await expect(confirm).toBeEnabled();
	await press(confirm);
	await expect(modal).toBeHidden();
	await expect(delivery).toContainText("Falhou");
	expect(app.api.callsTo("PATCH /deliveries/{deliveryId}/status").at(-1)?.body).toMatchObject({
		failureReason: "Cliente ausente",
		status: "falhou",
	});
});

test("deliveries are ordered by zip code, and only the courier's own are listed", async ({ page }) => {
	const app = await openApp(page, { role: "courier" });
	const base = makeDelivery(app.company);
	const address = base.order.address!;
	app.api.state(deliveries).deliveries = [
		withOrder({ ...base, id: "a" }, { address: { ...address, zipCode: "59000000" }, customerName: "Longe" }),
		withOrder({ ...base, id: "b" }, { address: { ...address, zipCode: "50000000" }, customerName: "Perto" }),
		withOrder({ ...base, courierId: "other", id: "c" }, { customerName: "De outro" }),
	];
	await app.goto("/courier");
	await expect(page.getByText(/^(Longe|Perto|De outro)$/)).toHaveText(["Perto", "Longe"]);
});

test("loading, empty and failure are told apart", async ({ page }) => {
	const app = await openApp(page, { role: "courier" });
	app.api.state(deliveries).deliveries = [];
	const release = app.api.hold("GET /deliveries");
	await app.goto("/courier");
	await expect(page.getByRole("heading", { name: "Entregas" })).toBeVisible();
	await expect(page.getByText("Nenhuma entrega atribuída a você.")).toBeHidden();
	release();
	await expect(page.getByText("Nenhuma entrega atribuída a você.")).toBeVisible();
	app.api.fail("GET /deliveries", 500);
	await page.reload();
	await expect(page.getByText("Não foi possível carregar suas entregas.")).toBeVisible({ timeout: 15_000 });
});

test("a change that fails says what failed and leaves the delivery as it was", async ({ page }) => {
	const app = await openApp(page, { role: "courier" });
	app.api.fail("PATCH /deliveries/{deliveryId}/status", 500);
	await app.goto("/courier");
	await press(card(app, "Maria Silva").getByRole("button", { name: "Aceitar" }));
	await dismissAlert(app, "Não foi possível atualizar a entrega. Tente novamente.");
	await expect(card(app, "Maria Silva")).toContainText("Atribuída");
});

for (const role of ["visitor", "customer", "owner"] as const)
	test(`the deliveries are closed to: ${role}`, async ({ page }) => {
		const app = await openApp(page, { role });
		await app.goto("/courier");
		await expect(page).not.toHaveURL(/\/courier/);
		expect(app.api.callsTo("GET /deliveries")).toEqual([]);
	});
