import { companies, expect, openApp, test } from "./support/app";
import { covers } from "./support/coverage";

covers({ screens: ["/design-kit"] });

for (const company of companies)
	test(`the design kit opens with the brand of ${company.name}`, async ({ page }) => {
		const app = await openApp(page, { company, role: "visitor" });
		await app.goto("/design-kit");
		await expect(page.getByRole("heading", { level: 1, name: company.name })).toBeVisible();
		await expect(page.getByText(`Leitura — ${company.font}`)).toBeVisible();
	});
