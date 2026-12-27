import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createDeploymentDefaults } from "../src/shared/deployment-config";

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

interface ThemeColors {
	light?: Record<string, string>;
}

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
			select: {
				apiUrl: true,
				fontFamily: true,
				logoUrl: true,
				name: true,
				ownerEmail: true,
				siteUrl: true,
				slug: true,
				themeColors: true,
			},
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
const companyName = company?.name ?? slug ?? "Delivery";

const colors = (company?.themeColors as ThemeColors | null)?.light;
const themeColors = {
	background: colors?.background?.trim() || "#ffffff",
	border: colors?.border?.trim() || "#d4d4d4",
	card: colors?.card?.trim() || "#ffffff",
	foreground: colors?.foreground?.trim() || "#000000",
	muted: colors?.muted?.trim() || "#f5f5f5",
	mutedForeground: colors?.mutedForeground?.trim() || "#525252",
	primary: colors?.primary?.trim() || "#000000",
	primaryForeground: colors?.primaryForeground?.trim() || "#ffffff",
	surfaceSunken: colors?.surfaceSunken?.trim() || "#f5f5f5",
};

await writeFile(
	brandingPath,
	`export interface EmailBranding {
\tcompanyName: string;
\tfontFamily: string;
\tlogoUrl: string | null;
\tthemeColors: {
\t\tbackground: string;
\t\tborder: string;
\t\tcard: string;
\t\tforeground: string;
\t\tmuted: string;
\t\tmutedForeground: string;
\t\tprimary: string;
\t\tprimaryForeground: string;
\t\tsurfaceSunken: string;
\t};
}

export const emailBranding: EmailBranding = ${JSON.stringify(
		{
			companyName,
			fontFamily: company?.fontFamily?.trim() || "Inter",
			logoUrl: company?.logoUrl?.trim() || null,
			themeColors,
		},
		null,
		"\t",
	)};
`,
);

await writeFile(
	join(ROOT, "backend", "src", "shared", "infra", "deployment-defaults.ts"),
	`import type { DeploymentDefaults } from "../deployment-config";\n\nexport const deploymentDefaults: DeploymentDefaults = ${JSON.stringify(deploymentDefaults, null, "\t")};\n`,
);

console.log(`Injected backend email branding for ${companyName} (${slug}).`);
