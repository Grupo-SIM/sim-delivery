import receiptTemplate from "./support/api/domains/receipt-template";
import { type App, expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";
import { choose, press } from "./support/operation";

covers({ screens: ["/admin/receipt-template"] });

const SAVE = "PUT /receipt-template";
/** The block of a part of the receipt, in the order of the paper. */
const block = ({ page }: App, label: string) =>
	page
		.getByRole("main")
		.getByText(label, { exact: true })
		.locator("xpath=ancestor::div[contains(@class,'rounded-lg')][1]");
const save = ({ page }: App) => press(page.getByRole("button", { name: "Salvar modelo" }));
const types = (app: App) => app.api.state(receiptTemplate).template.blocks.map(each => each.type);

async function open(page: Parameters<typeof openApp>[0]) {
	const app = await openApp(page, { role: "manager" });
	await app.goto("/admin/receipt-template");
	await expect(block(app, "Nome da empresa")).toBeVisible();
	return app;
}

test("blocks are added, removed, moved and styled, and the saved model is there after reloading", async ({
	page,
}) => {
	const app = await open(page);
	// A field already on the paper is not offered again.
	const add = (name: string) => page.getByRole("button", { exact: true, name });
	await expect(add("Total")).toBeHidden();
	await press(add("Status"));
	await expect(add("Status")).toBeHidden();
	await press(block(app, "Itens do pedido").getByRole("button", { name: "Remover do recibo" }));
	await expect(add("Itens do pedido")).toBeVisible();
	await press(block(app, "Total").getByRole("button", { name: "Ocultar na via do cliente" }));
	await expect(block(app, "Total")).toContainText("Oculto na via do cliente");
	await choose(app, "Apresentação do número", "Gigante com fundo preto");
	await choose(app, "Estilo da linha", "Tracejado");

	await press(add("Texto personalizado"));
	const text = page.getByLabel("Conteúdo");
	await expect(text).toHaveValue("Obrigado pela preferência!");
	await text.fill("Volte sempre");
	await choose(app, "Alinhamento", "À direita");
	await choose(app, "Tamanho", "Grande");
	await page.getByLabel("Usar negrito").check();

	// By the keyboard, as someone without a mouse would.
	const handle = block(app, "Número do pedido").getByRole("button", { name: "Arrastar para reordenar" });
	await handle.focus();
	await page.keyboard.press("Space");
	await expect(handle).toHaveAttribute("aria-pressed", "true");
	await page.keyboard.press("ArrowUp");
	await expect(page.getByText(/was moved over droppable area company/)).toBeAttached();
	await page.keyboard.press("Space");

	await save(app);
	await expect(page.getByText("Modelo do recibo salvo.")).toBeVisible();
	expect(types(app)).toEqual(["orderNumber", "companyName", "separator", "total", "status", "text"]);
	const [number, , line, total, , message] = app.api.state(receiptTemplate).template.blocks;
	expect(number).toMatchObject({ orderNumberStyle: "giant" });
	expect(line).toMatchObject({ separatorStyle: "dashed" });
	expect(total).toMatchObject({ hiddenForCustomer: true });
	expect(message).toMatchObject({ align: "right", bold: true, content: "Volte sempre", size: "large" });
	await page.reload();
	await expect(page.getByLabel("Conteúdo")).toHaveValue("Volte sempre");
	await expect(block(app, "Total")).toContainText("Oculto na via do cliente");
});

test("an empty receipt is not saved, and the default can be restored", async ({ page }) => {
	const app = await open(page);
	const remove = page.getByRole("button", { name: "Remover do recibo" });
	for (let left = types(app).length; left > 0; left--) {
		await press(remove.first());
		await expect(remove).toHaveCount(left - 1);
	}
	await save(app);
	await expect(page.getByText("Adicione pelo menos um bloco ao recibo.")).toBeVisible();
	expect(app.api.callsTo(SAVE)).toEqual([]);
	await press(page.getByRole("button", { name: "Restaurar padrão" }));
	await expect(page.getByText("Modelo padrão restaurado na edição. Salve para aplicar.")).toBeVisible();
	expect(types(app)).toHaveLength(5);
	await save(app);
	await expect(page.getByText("Modelo do recibo salvo.")).toBeVisible();
	expect(types(app)).toHaveLength(24);
});

test("a failure while saving keeps the edition", async ({ page }) => {
	const app = await open(page);
	const recover = app.api.fail(SAVE, 500);
	await press(page.getByRole("button", { exact: true, name: "Texto personalizado" }));
	await page.getByLabel("Conteúdo").fill("Não me perca");
	await save(app);
	await expect(page.getByText("Não foi possível salvar o modelo do recibo.")).toBeVisible();
	await expect(page.getByLabel("Conteúdo")).toHaveValue("Não me perca");
	recover();
	await save(app);
	await expect(page.getByText("Modelo do recibo salvo.")).toBeVisible();
	expect(types(app).at(-1)).toBe("text");
});

test("the preview is made again for the copy of the customer", async ({ page }) => {
	const app = await open(page);
	const frame = page.getByTitle("Prévia do recibo térmico");
	await expect(frame).toHaveAttribute("src", /^blob:/);
	const store = await frame.getAttribute("src");
	await press(page.getByRole("button", { exact: true, name: "Via do cliente" }));
	await expect(page.getByRole("button", { exact: true, name: "Via do cliente" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await expect(frame).not.toHaveAttribute("src", store!);
	await expect(frame).toHaveAttribute("src", /^blob:/);
	expect(app.api.callsTo(SAVE)).toEqual([]);
});

test("loading and failure offer nothing to edit", async ({ page }) => {
	const app = await openApp(page, { role: "owner" });
	const release = app.api.hold("GET /receipt-template");
	await app.goto("/admin/receipt-template");
	await expect(page.getByRole("heading", { name: "Personalização do recibo" })).toBeVisible();
	await expect(page.getByRole("button", { name: "Salvar modelo" })).toBeHidden();
	app.api.fail("GET /receipt-template", 500);
	release();
	await expect(page.getByText("Não foi possível carregar o modelo do recibo.")).toBeVisible({
		timeout: 15_000,
	});
	await expect(page.getByRole("button", { name: "Salvar modelo" })).toBeHidden();
});

for (const role of ["attendant", "kitchen"] as const)
	test(`the model is closed to: ${role}`, async ({ page }) => {
		const app = await openApp(page, { role });
		await app.goto("/admin/receipt-template");
		await expect(page).toHaveURL(/\/admin\/orders\/?$/);
		expect(app.api.callsTo("GET /receipt-template")).toEqual([]);
	});
