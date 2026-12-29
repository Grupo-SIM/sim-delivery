import { reply } from "./support/api/domain";
import finance, { makeWallet, makeWithdrawal } from "./support/api/domains/finance";
import { type App, expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import { choose, closesEveryWay, dismissAlert, press } from "./support/operation";

covers({ modals: ["WithdrawalRequestModal"], screens: ["/admin/finance/withdrawals"] });

const REQUEST = "POST /finance/withdrawals";
const stat = ({ page }: App, label: string) =>
	page.getByRole("main").last().getByText(label, { exact: true }).locator("..");
const dialogOf = ({ page }: App) => page.getByRole("dialog", { name: "Solicitar saque" });
const openRequest = (app: App) => press(app.page.getByRole("button", { name: "Solicitar saque" }));

test("a withdrawal is requested, leaves the balance and enters the history", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto("/admin/finance/withdrawals");
	await expect(stat(app, "Saldo disponível")).toContainText("R$ 500,00");
	await expect(stat(app, "Taxa de saque")).toContainText("R$ 2,00Valor mínimo: R$ 10,00");
	await openRequest(app);
	const dialog = dialogOf(app);
	const amount = dialog.getByLabel("Valor do saque");
	const confirm = dialog.getByRole("button", { name: "Confirmar saque" });
	await expect(confirm).toBeDisabled();
	await expect(dialog.getByLabel("Chave Pix (CNPJ da empresa)")).toHaveValue("11.222.333/0001-81");

	await amount.fill("9,99");
	await expect(dialog).toContainText("Mínimo: R$ 10,00.");
	await expect(confirm).toBeDisabled();
	await amount.fill("500,01");
	await expect(dialog).toContainText("Valor acima do saldo disponível.");
	// Even with the quote answered.
	await expect(dialog).toContainText("LíquidoR$ 498,01");
	await expect(confirm).toBeDisabled();
	await amount.fill("500,00");
	await expect(dialog).toContainText("LíquidoR$ 498,00");
	await press(confirm);
	await expect(page.getByText("Saque solicitado com sucesso.")).toBeVisible();
	await expect(dialog).toBeHidden();
	await expect(stat(app, "Saldo disponível")).toContainText("R$ 0,00");
	await expect(stat(app, "Saldo em processamento")).toContainText("R$ 500,001 saque em processamento");
	await expect(page.getByRole("row", { name: /Pendente/ })).toContainText(
		"R$ 500,00R$ 2,00R$ 498,00Empresa",
	);
	await expect(page.getByRole("button", { name: "Solicitar saque" })).toBeDisabled();
	expect(app.api.callsTo(REQUEST).map(call => call.body)).toEqual([
		{ grossAmountCents: 50_000, unitId: null },
	]);
});

test("a refused request keeps the amount, and a refused quote says why", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto("/admin/finance/withdrawals");
	await openRequest(app);
	const dialog = dialogOf(app);
	const amount = dialog.getByLabel("Valor do saque");
	const recoverQuote = app.api.fail(
		"POST /finance/withdrawals/quote",
		reply(422, { description: "Fora do horário de saque.", error: "QUOTE_REFUSED" }),
	);
	await amount.fill("50,00");
	await expect(dialog).toContainText("Fora do horário de saque.");
	await expect(dialog.getByRole("button", { name: "Confirmar saque" })).toBeDisabled();
	recoverQuote();
	const recover = app.api.fail(REQUEST, 500);
	await amount.fill("");
	await amount.pressSequentially("60,05");
	await press(dialog.getByRole("button", { name: "Confirmar saque" }));
	await dismissAlert(app, "Não foi possível solicitar o saque.");
	await expect(amount).toHaveValue("R$ 60,05");
	recover();
	await press(dialog.getByRole("button", { name: "Confirmar saque" }));
	await expect(dialog).toBeHidden();
	await expect(stat(app, "Saldo disponível")).toContainText("R$ 439,95");
});

test("the request closes without asking for anything and forgets the amount", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	await app.goto("/admin/finance/withdrawals");
	await closesEveryWay(
		app,
		"Solicitar saque",
		async () => {
			await openRequest(app);
			await expect(dialogOf(app).getByLabel("Valor do saque")).toHaveValue("");
			await dialogOf(app).getByLabel("Valor do saque").fill("20,00");
		},
		"Descartar",
	);
	expect(app.api.callsTo(REQUEST)).toEqual([]);
});

test("units with their own CNPJ are withdrawn one by one", async ({ page }) => {
	const app = await openApp(page, { role: "owner", units: ["centro", "praia"] });
	const document = { availableBalanceCents: 30_000, canRequest: true, cnpj: "11222333000181" };
	app.api.state(finance).wallet = makeWallet({
		documents: [
			{ ...document, label: "Centro", unitId: app.unitId() },
			{
				...document,
				availableBalanceCents: 20_000,
				cnpj: "11222333000262",
				label: "Praia",
				unitId: app.unitId("praia"),
			},
			{ ...document, canRequest: false, cnpj: "11222333000343", label: "Sítio", unitId: "farm" },
		],
	});
	await app.goto("/admin/finance/withdrawals");
	const unit = (label: string) => page.getByRole("listitem").filter({ hasText: label });
	await expect(unit("Sítio").getByRole("button", { name: "Sacar" })).toBeDisabled();
	await press(unit("Praia").getByRole("button", { name: "Sacar" }));
	const dialog = dialogOf(app);
	await expect(dialog.getByLabel("Chave Pix (CNPJ da unidade)")).toHaveValue("11.222.333/0002-62");
	await expect(dialog).toContainText("DisponívelR$ 200,00");
	await choose(app, "Unidade do saque", "Sítio — 11.222.333/0003-43 · R$ 300,00");
	await expect(dialog).toContainText("Já existe um saque em andamento para esta unidade.");
	await choose(app, "Unidade do saque", "Centro — 11.222.333/0001-81 · R$ 300,00");
	await dialog.getByLabel("Valor do saque").fill("100,00");
	await press(dialog.getByRole("button", { name: "Confirmar saque" }));
	await expect(dialog).toBeHidden();
	await expect(unit("Centro")).toContainText("R$ 200,00");
	await expect(unit("Centro").getByRole("button", { name: "Sacar" })).toBeDisabled();
	await expect(page.getByRole("row", { name: /Pendente/ })).toContainText("R$ 98,00Centro");
	expect(app.api.callsTo(REQUEST)[0]!.body).toEqual({ grossAmountCents: 10_000, unitId: app.unitId() });
});

test("the history names the unit of each withdrawal instead of its Pix key", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.state(finance).withdrawals = [
		makeWithdrawal({ id: "unit", unitId: app.unitId(), unitName: "Centro" }),
		makeWithdrawal({ id: "company" }),
		makeWithdrawal({ id: "removed", unitId: "removed" }),
	];
	await app.goto("/admin/finance/withdrawals");
	await expect(page.getByRole("columnheader", { name: "Unidade" })).toBeVisible();
	await expect(page.getByRole("columnheader", { name: "Chave Pix" })).toHaveCount(0);
	const unitCell = (row: number) => page.getByRole("row").nth(row).getByRole("cell").nth(4);
	await expect(unitCell(1)).toHaveText("Centro");
	await expect(unitCell(2)).toHaveText("Empresa");
	// The unit no longer exists: the key is what is left to identify it.
	await expect(unitCell(3)).toHaveText("112••••181");
});

test("the history has pages, receipts and the reason of a refusal", async ({ page }) => {
	const app = await openApp(page, { role: "unitOwner" });
	app.api.state(finance).withdrawals = [
		makeWithdrawal(),
		makeWithdrawal({
			id: "refused",
			receiptAvailable: false,
			rejectionReason: "Conta encerrada",
			status: "REJECTED",
		}),
		...Array.from({ length: 9 }, (_, index) =>
			makeWithdrawal({ grossAmountCents: 1100 + index, id: `more-${index}`, receiptAvailable: false }),
		),
	];
	await app.goto("/admin/finance/withdrawals");
	await expect(page.getByRole("row", { name: /Rejeitado/ })).toContainText(
		"Motivo da recusa: Conta encerrada",
	);
	const receipt = page.getByRole("button", { name: "Baixar comprovante do saque" });
	await expect(receipt).toHaveCount(1);
	const download = page.waitForEvent("download");
	await press(receipt);
	expect((await download).suggestedFilename()).toBe("comprovante-saque-withdrawal.pdf");
	app.api.fail("GET /finance/withdrawals/{withdrawalId}/receipt", 400);
	await press(receipt);
	await expect(page.getByText("Não foi possível baixar o comprovante. Tente novamente.")).toBeVisible();

	await expect(page.getByRole("button", { name: "Anterior" })).toBeDisabled();
	await press(page.getByRole("button", { name: "Próxima" }));
	await expect(page.getByText("2 / 2")).toBeVisible();
	await expect(page.getByRole("row", { name: /R\$ 11,08/ })).toBeVisible();
	await expect(page.getByRole("button", { name: "Próxima" })).toBeDisabled();
	expect(app.api.callsTo("GET /finance/withdrawals").at(-1)!.query.get("unitId")).toBe(app.unitId());
});

test("a company that is not ready to withdraw is told why", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const state = app.api.state(finance);
	state.withdrawals = [];
	state.wallet = makeWallet({
		availableBalanceCents: 0,
		canRequest: false,
		configured: false,
		documents: [],
	});
	const releases = ["GET /finance/wallet", "GET /finance/withdrawals"].map(key => app.api.hold(key));
	await app.goto("/admin/finance/withdrawals");
	await expect(stat(app, "Saldo disponível")).toBeVisible();
	await expect(stat(app, "Saldo disponível")).not.toContainText("R$");
	await expect(page.getByText("Nenhum saque solicitado.")).toBeHidden();
	for (const release of releases) release();
	await expect(page.getByText("CPF/CNPJ e carteira ainda não configurados.")).toBeVisible();
	await expect(page.getByText("Nenhum saque solicitado.")).toBeVisible();
	await expect(page.getByRole("button", { name: "Solicitar saque" })).toBeDisabled();
	state.wallet = makeWallet({ canRequest: false });
	await page.reload();
	await expect(page.getByText(/^Saque indisponível no momento/)).toBeVisible();
});

test("a balance that does not load is not shown as zero", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	app.api.fail("GET /finance/wallet", 500);
	app.api.fail("GET /finance/withdrawals", 500);
	await app.goto("/admin/finance/withdrawals");
	await expect(page.getByText(/^Não foi possível consultar a carteira\./)).toBeVisible({ timeout: 15_000 });
	await expect(page.getByText("Não foi possível carregar o histórico de saques.")).toBeVisible();
	await expect(page.getByRole("button", { name: "Solicitar saque" })).toBeDisabled();
	await expect(page.getByRole("main").last()).not.toContainText("R$ 0,00");
	await expect(page.getByRole("main").last()).not.toContainText("0 saques em processamento");
});

test("a manager does not see the balance", async ({ page }) => {
	const app = await openApp(page, { role: "manager" });
	await app.goto("/admin/finance/withdrawals");
	await expect.poll(() => app.api.callsTo("GET /units").length).toBeGreaterThan(0);
	await expect(page.getByText("Saldo disponível")).toBeHidden();
	expect(app.api.calls.filter(call => call.path.startsWith("/finance"))).toEqual([]);
});
