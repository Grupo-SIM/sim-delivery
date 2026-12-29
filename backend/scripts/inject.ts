import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createDeploymentDefaults, deploymentCompanySelect } from "../src/shared/deployment-config";
import { createEmailBranding } from "../src/shared/email-branding";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const brandingPath = join(ROOT, "backend", "src", "shared", "infra", "branding.ts");

if (process.env.NODE_ENV !== "production") {
	async function readEnvFile(path: string) {
		if (!existsSync(path)) return {};
		const lines = (await readFile(path, "utf8")).split("\n");
		return Object.fromEntries(
			lines.flatMap(line => {
				const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
				if (!match) return [];
				const rawValue = match[2];
				const value =
					rawValue.length >= 2 && ["'", '"'].includes(rawValue[0]) && rawValue.at(-1) === rawValue[0]
						? rawValue.slice(1, -1)
						: rawValue;
				return [[match[1], value]];
			}),
		);
	}

	for (const [key, value] of Object.entries(await readEnvFile(join(ROOT, "packages", "sql", ".env")))) {
		process.env[key] ??= value;
	}
}

const slug = process.env.COMPANY_SLUG?.trim();

let company: {
	fontFamily: string | null;
	logoUrl: string | null;
	name: string;
	themeColors: unknown;
	apiUrl: string | null;
	siteUrl: string | null;
	ownerEmail: string | null;
	slug: string;
} | null = null;

if (slug) {
	const { PrismaClient, adapter } = await import("../../packages/sql/src/index.ts");
	const prisma = new PrismaClient({ adapter });

	try {
		company = await prisma.company.findUnique({
			select: deploymentCompanySelect,
			where: { slug },
		});
	} catch (error) {
		// First deployment: migrations have not created the schema yet.
		const missingTable =
			(error as { code?: string })?.code === "P2021" || String(error).includes("TableDoesNotExist");
		if (!missingTable) throw error;
		console.warn("Company table does not exist yet; injecting backend defaults.");
		company = null;
	} finally {
		await prisma.$disconnect();
	}

	if (!company) console.warn(`Company "${slug}" not found; injecting backend defaults.`);
} else {
	console.log("COMPANY_SLUG not set; injecting neutral backend defaults for runtime configuration.");
}

const deploymentDefaults = company ? createDeploymentDefaults(company) : slug ? { COMPANY_SLUG: slug } : {};
const emailBranding = createEmailBranding(company, slug);

await writeFile(
	brandingPath,
	`import type { EmailBranding } from "../email-branding";\n\nexport const emailBranding: EmailBranding = ${JSON.stringify(emailBranding, null, "\t")};\n`,
);

await writeFile(
	join(ROOT, "backend", "src", "shared", "infra", "deployment-defaults.ts"),
	`import type { DeploymentDefaults } from "../deployment-config";\n\nexport const deploymentDefaults: DeploymentDefaults = ${JSON.stringify(deploymentDefaults, null, "\t")};\n`,
);

console.log(`Injected backend email branding for ${emailBranding.companyName} (${slug}).`);
