import type { Page } from "@playwright/test";
import staff, { makeStaff } from "./support/api/domains/staff";
import { expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import {
	choose,
	closesEveryWay,
	confirmTwice,
	dismissAlert,
	loadsAndFails,
	press,
	silencePanelHome,
	staysDisabled,
	toast,
} from "./support/management";

covers({ modals: ["StaffEditorModal"], screens: ["/admin/staff"] });

const path = "/admin/staff";
const row = (page: Page, name: string) => page.getByRole("row", { name: new RegExp(name) });
const form = (page: Page) =>
	page.locator("form").filter({ has: page.getByRole("button", { name: "Convidar funcionário" }) });
const editor = (page: Page) => page.getByRole("dialog", { name: "Editar funcionário" });

test("the team is listed by name with role and units, and the owner cannot be changed", async ({ page }) => {
	const app = await openApp(page, { role: "owner", units: ["centro", "praia"] });
	app.api.state(staff).staff.push(
		makeStaff({
			email: "zeca@equipe.test",
			id: "zeca",
			name: "Zeca",
			role: "courier",
			unitIds: [app.unitId("praia")],
		}),
		makeStaff({ email: "bia@equipe.test", id: "bia", name: "Bia", role: "kitchen", unitIds: [] }),
	);
	await app.goto(path);
	await expect(page.locator("tbody tr td:first-child")).toHaveText(["Ana Souza", "Bia", "Dona Rita", "Zeca"]);
	await expect(row(page, "Ana Souza")).toContainText("Atendente");
	await expect(row(page, "Ana Souza")).toContainText("Aurora Centro, Padaria Aurora Praia");
	await expect(row(page, "Bia")).toContainText("Nenhuma unidade");
	await expect(row(page, "Zeca")).toContainText("Entregador");
	await expect(row(page, "Dona Rita")).toContainText("Proprietário");
	await expect(row(page, "Dona Rita").getByRole("button")).toHaveCount(0);

	await page.getByLabel("Buscar equipe").fill("zeca@");
	await expect(row(page, "Ana Souza")).toBeHidden();
	await expect(row(page, "Zeca")).toBeVisible();
	await page.getByLabel("Buscar equipe").fill("ninguém");
	await expect(page.getByText("Nenhum funcionário ainda.")).toBeVisible();
});

test("shows the loading state and the failure of the API", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await loadsAndFails(app, { error: "Não foi possível carregar a equipe.", key: "GET /staff", path });
	await page.reload();
	await expect(row(page, "Ana Souza")).toBeVisible();
});

test("a person is invited to the chosen units with the chosen role", async ({ page }) => {
	const app = await openApp(page, { role: "owner", units: ["centro", "praia"] });
	await app.goto(path);
	const invite = form(page).getByRole("button", { name: "Convidar funcionário" });
	await form(page).getByLabel("Nome").fill("Caio Lima");
	await form(page).getByRole("textbox", { exact: true, name: "E-mail" }).fill("caio@equipe.test");
	await staysDisabled(invite);
	await choose(form(page).getByLabel("Cargo"), "Cozinheiro");
	await form(page).getByLabel("Padaria Aurora Praia").press("Space");
	await press(invite);
	await toast(page, "E-mail para definição de senha enviado.");
	await expect(row(page, "Caio Lima")).toContainText("Cozinheiro");
	await expect(row(page, "Caio Lima")).toContainText("Padaria Aurora Praia");
	expect(app.api.callsTo("POST /staff").map(call => call.body)).toEqual([
		{ email: "caio@equipe.test", name: "Caio Lima", role: "kitchen", unitIds: [app.unitId("praia")] },
	]);
	await expect(form(page).getByLabel("Nome")).toHaveValue("");
});

test("an owner without units owns the company; with units, only them", async ({ page }) => {
	const app = await openApp(page, { role: "owner", units: ["centro", "praia"] });
	await app.goto(path);
	const invite = form(page).getByRole("button", { name: "Convidar funcionário" });
	await form(page).getByLabel("Nome").fill("Sócia");
	await form(page).getByRole("textbox", { exact: true, name: "E-mail" }).fill("socia@equipe.test");
	await choose(form(page).getByLabel("Cargo"), "Proprietário");
	await expect(form(page).getByText("Sem selecionar unidades, é proprietário da empresa.")).toBeVisible();
	await press(invite);
	await expect(row(page, "Sócia")).toContainText("—");

	await form(page).getByLabel("Nome").fill("Filho");
	await form(page).getByRole("textbox", { exact: true, name: "E-mail" }).fill("filho@equipe.test");
	await choose(form(page).getByLabel("Cargo"), "Proprietário");
	await form(page).getByLabel("Aurora Centro").press("Space");
	await press(invite);
	await expect(row(page, "Filho")).toContainText("Aurora Centro");
	expect(app.api.callsTo("POST /staff").map(({ body: { role, unitIds } }) => ({ role, unitIds }))).toEqual([
		{ role: "owner", unitIds: undefined },
		{ role: "unitOwner", unitIds: [app.unitId("centro")] },
	]);
});

test("a taken email is explained and nothing typed is lost", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(path);
	const invite = form(page).getByRole("button", { name: "Convidar funcionário" });
	await form(page).getByLabel("Nome").fill("Outra Ana");
	await form(page).getByRole("textbox", { exact: true, name: "E-mail" }).fill("ana@equipe.test");
	await form(page).getByLabel("Senha (opcional)").fill("segredo1");
	await press(invite);
	await expect(form(page).getByText("Este e-mail já está em uso.")).toBeVisible();
	await expect(form(page).getByLabel("Nome")).toHaveValue("Outra Ana");

	app.api.fail("POST /staff", 500, { times: 1 });
	await form(page).getByRole("textbox", { exact: true, name: "E-mail" }).fill("outra@equipe.test");
	await press(invite);
	await expect(form(page).getByText("Não foi possível convidar o funcionário.")).toBeVisible();
	await press(invite);
	await expect(row(page, "Outra Ana")).toContainText("Aurora Centro");
	expect(app.api.callsTo("POST /staff").at(-1)!.body).toEqual({
		email: "outra@equipe.test",
		name: "Outra Ana",
		password: "segredo1",
		role: "attendant",
		unitIds: [app.unitId()],
	});
});

test("an invalid email or a short password is not sent", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(path);
	const invite = form(page).getByRole("button", { name: "Convidar funcionário" });
	await form(page).getByLabel("Nome").fill("Caio");
	await form(page).getByRole("textbox", { exact: true, name: "E-mail" }).fill("caio");
	await press(invite);
	await expect(form(page).locator("input:invalid")).toBeFocused();
	await form(page).getByRole("textbox", { exact: true, name: "E-mail" }).fill("caio@equipe.test");
	await form(page).getByLabel("Senha (opcional)").pressSequentially("12345");
	await press(invite);
	await expect(form(page).locator("input:invalid")).toHaveAttribute("name", "password");
	expect(app.api.callsTo("POST /staff")).toHaveLength(0);
});

test("role and units of a person are changed", async ({ page }) => {
	const app = await openApp(page, { role: "owner", units: ["centro", "praia"] });
	await app.goto(path);
	const edit = row(page, "Ana Souza").getByRole("button", { name: "Editar" });
	await closesEveryWay(page, { cancel: "Descartar", open: edit, title: "Editar funcionário" });

	await edit.press("Enter");
	const save = editor(page).getByRole("button", { name: "Salvar" });
	await expect(editor(page).getByText("ana@equipe.test")).toBeVisible();
	await editor(page).getByLabel("Aurora Centro").press("Space");
	await editor(page).getByLabel("Padaria Aurora Praia").press("Space");
	await expect(save).toBeDisabled();
	await editor(page).getByLabel("Padaria Aurora Praia").press("Space");
	await choose(editor(page).getByLabel("Cargo"), "Gerente");

	app.api.fail("PATCH /staff/{staffId}", 500, { times: 1 });
	await press(save);
	await dismissAlert(page, "Não foi possível atualizar o funcionário.");
	await expect(editor(page).getByLabel("Cargo")).toContainText("Gerente");
	await press(save);
	await toast(page, "Funcionário atualizado.");
	await expect(editor(page)).toBeHidden();
	await expect(row(page, "Ana Souza")).toContainText("Gerente");
	await expect(row(page, "Ana Souza")).not.toContainText("Aurora Centro");
});

test("a person is removed only after confirming", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto(path);
	const target = row(page, "Ana Souza");
	const recover = app.api.fail("DELETE /staff/{staffId}", 500);
	await target.getByRole("button", { name: "Remover" }).press("Enter");
	await expect(page.getByText("Remover Ana Souza da equipe?")).toBeVisible();
	expect(app.api.callsTo("DELETE /staff/{staffId}")).toHaveLength(0);
	await target.getByRole("button", { name: "Remover" }).press("Enter");
	await dismissAlert(page, "Não foi possível remover o funcionário.");
	recover();
	await confirmTwice(target, "Remover");
	await toast(page, "Funcionário removido.");
	await expect(target).toBeHidden();
	await expect(row(page, "Dona Rita")).toBeVisible();
});

test("a manager invites nobody above and keeps the units they cannot see", async ({ page }) => {
	const app = await openApp(page, { assignedUnits: ["praia"], role: "manager", units: ["centro", "praia"] });
	app.api.state(staff).staff.push(
		makeStaff({
			email: "socio@equipe.test",
			id: "socio",
			name: "Sócio",
			role: "unitOwner",
			unitIds: [app.unitId("praia")],
		}),
	);
	await app.goto(path);
	await form(page).getByLabel("Nome").fill("Novo");
	await form(page).getByLabel("Cargo").press("Enter");
	await expect(page.getByRole("listbox").getByRole("option")).toHaveText([
		"Gerente",
		"Atendente",
		"Cozinheiro",
		"Entregador",
	]);
	await page.keyboard.press("Escape");
	await expect(row(page, "Sócio").getByRole("button")).toHaveCount(0);

	await row(page, "Ana Souza").getByRole("button", { name: "Editar" }).press("Enter");
	await choose(editor(page).getByLabel("Cargo"), "Entregador");
	await editor(page).getByRole("button", { name: "Salvar" }).press("Enter");
	await expect(row(page, "Ana Souza")).toContainText("Entregador");
	expect(app.api.state(staff).staff.find(member => member.id === "ana")!.unitIds).toEqual([
		app.unitId("centro"),
		app.unitId("praia"),
	]);
});

test("attendants are sent to the orders", async ({ page }) => {
	const app = await openApp(page, { role: "attendant" });
	silencePanelHome(app);
	await app.goto(path);
	await expect(page).toHaveURL(/\/admin\/orders/);
	expect(app.api.callsTo("GET /staff")).toHaveLength(0);
});
