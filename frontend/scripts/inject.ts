/**
 * Resolves the company selected by VITE_COMPANY_SLUG directly through Prisma,
 * then writes the static storefront and Tauri branding artifacts.
 *
 * Runs automatically before `frontend` build and dev commands.
 */

import { existsSync } from "node:fs";
import { copyFile, cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { fontFaceCss, fontMetricsToCss, isFontFile } from "../src/lib/google-fonts";
import { resolveThemeColors, themeColorsToCss } from "../src/lib/theme-colors";
import { fetchBrandingAsset, resolveBrandingAssetUrl } from "./branding-assets";
import { squareIconSource } from "./branding-icons";
import { productPreloadNginxMap } from "./product-preload";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FRONTEND = join(ROOT, "frontend");
let stage: string;

const indexHtmlPath = join(FRONTEND, "scripts", "defaults", "index.html");

async function readEnvFile(path: string) {
	if (!existsSync(path)) return {};
	const lines = (await readFile(path, "utf8")).split("\n");
	return Object.fromEntries(
		lines.flatMap(line => {
			const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
			if (!match || match[1].startsWith("#")) return [];
			const rawValue = match[2];
			const value =
				rawValue.length >= 2 && ["'", '"'].includes(rawValue[0]) && rawValue.at(-1) === rawValue[0]
					? rawValue.slice(1, -1)
					: rawValue;
			return [[match[1], value]];
		}),
	);
}

if (process.env.NODE_ENV !== "production") {
	// Explicit process variables win. Local frontend values override frontend/.env.
	const databaseEnv = await readEnvFile(join(ROOT, "packages", "sql", ".env"));
	const frontendEnv = {
		...(await readEnvFile(join(FRONTEND, ".env"))),
		...(await readEnvFile(join(FRONTEND, ".env.local"))),
	};

	for (const [key, value] of Object.entries({ ...databaseEnv, ...frontendEnv })) {
		process.env[key] ??= value;
	}
}

const slug = process.env.COMPANY_SLUG?.trim() || process.env.VITE_COMPANY_SLUG?.trim();
if (!slug) throw new Error("COMPANY_SLUG (or VITE_COMPANY_SLUG) is required to run the branded frontend.");

interface ThemeColors {
	dark: Record<string, string>;
	light: Record<string, string>;
}

const DEFAULT_FONT_FAMILY = "Inter";
const DEFAULT_FONT_DISPLAY = "Inter";

interface CompanyBranding {
	welcomeTitle: string | null;
	welcomeTitleAccent: string | null;
	welcomeEyebrow: string | null;
	welcomeDescription: string | null;
	allowThemeToggle: boolean;
	apiUrl: string | null;
	defaultTheme: string | null;
	fontDisplay: string | null;
	fontDisplayUrl: string | null;
	fontFamily: string | null;
	fontFamilyUrl: string | null;
	fontDisplayScale: number | null;
	fontDisplayWeight: number | null;
	fontFamilyScale: number | null;
	fontFamilyWeight: number | null;
	footerText: string | null;
	ga4Id: string | null;
	gtmId: string | null;
	logoUrl: string | null;
	metaPixelId: string | null;
	mobileIconUrl: string | null;
	name: string;
	packageName: string | null;
	siteUrl: string | null;
	themeColors: ThemeColors | null;
}

function extensionFrom(contentType: string | null, sourceUrl: string) {
	const extensions: Record<string, string> = {
		"image/avif": "avif",
		"image/jpeg": "jpg",
		"image/png": "png",
		"image/svg+xml": "svg",
		"image/webp": "webp",
	};
	const mediaType = contentType?.split(";", 1)[0];
	if (mediaType && extensions[mediaType]) return extensions[mediaType];
	const fromUrl = new URL(sourceUrl).pathname.match(/\.([a-zA-Z0-9]+)$/)?.[1]?.toLowerCase();
	return fromUrl && ["avif", "jpg", "jpeg", "png", "svg", "webp"].includes(fromUrl) ? fromUrl : "png";
}

function createBrandingCss(
	colors: ThemeColors,
	fontFamily: string,
	fontDisplay: string,
	fontFamilyUrl?: string | null,
	fontDisplayUrl?: string | null,
	metrics: Parameters<typeof fontMetricsToCss>[0] = {},
) {
	// Own font files are declared here (not only at runtime) so the browser can fetch them as soon as the CSS is parsed.
	const fontFaces = [
		isFontFile(fontFamilyUrl) && fontFaceCss(fontFamily, fontFamilyUrl),
		isFontFile(fontDisplayUrl) && fontFaceCss(fontDisplay, fontDisplayUrl),
	]
		.filter(Boolean)
		.join("");
	const fontVariables = `--font-sans:"${fontFamily}", system-ui, sans-serif;--font-display:"${fontDisplay}", "${fontFamily}", system-ui, sans-serif;${fontMetricsToCss(metrics)}`;
	return `${fontFaces}${themeColorsToCss(colors as Parameters<typeof themeColorsToCss>[0])}:root{${fontVariables}}\n`;
}

function googleFontsUrl(families: string[]) {
	const params = [...new Set(families)]
		.map(
			family =>
				`family=${encodeURIComponent(family.trim()).replace(/%20/g, "+")}:wght@400;500;600;700;800;900`,
		)
		.join("&");
	return `https://fonts.googleapis.com/css2?${params}&display=swap`;
}

function requireBuildValue<T>(value: T | null, name: string): T {
	if (value === null) throw new Error(`Company "${slug}" needs ${name} before frontend build.`);
	return value;
}

/** Retries transient connection failures (e.g. ETIMEDOUT from CI runners) with exponential backoff. */
async function withRetry<T>(run: () => Promise<T>, attempts = 5, delayMs = 2000): Promise<T> {
	for (let attempt = 1; ; attempt++) {
		try {
			return await run();
		} catch (error) {
			if (attempt >= attempts) throw error;
			const wait = delayMs * 2 ** (attempt - 1);
			console.warn(`Database query failed (attempt ${attempt}/${attempts}), retrying in ${wait}ms.`);
			await new Promise(resolve => setTimeout(resolve, wait));
		}
	}
}

const { PrismaClient, adapter } = await import("../../packages/sql/src/index.ts");
const prisma = new PrismaClient({ adapter });

let company: CompanyBranding | null;
let products: { id: string; imageUrl: string }[] = [];
try {
	const branding = await withRetry(() =>
		prisma.company.findUnique({
			select: {
				allowThemeToggle: true,
				apiUrl: true,
				defaultTheme: true,
				fontDisplay: true,
				fontDisplayScale: true,
				fontDisplayUrl: true,
				fontDisplayWeight: true,
				fontFamily: true,
				fontFamilyScale: true,
				fontFamilyUrl: true,
				fontFamilyWeight: true,
				footerText: true,
				ga4Id: true,
				gtmId: true,
				logoUrl: true,
				metaPixelId: true,
				mobileIconUrl: true,
				name: true,
				packageName: true,
				siteUrl: true,
				themeColors: true,
			},
			where: { slug },
		}),
	);
	// Builds can precede deployment migrations. JSON lookup returns null for absent
	// optional copy columns while still surfacing database/required branding errors.
	const [welcomeCopy] = branding
		? await withRetry(
				() =>
					prisma.$queryRaw<
						{
							welcomeTitle: string | null;
							welcomeTitleAccent: string | null;
							welcomeEyebrow: string | null;
							welcomeDescription: string | null;
						}[]
					>`
				SELECT to_jsonb(c)->>'welcomeTitle' AS "welcomeTitle",
				       to_jsonb(c)->>'welcomeTitleAccent' AS "welcomeTitleAccent",
				       to_jsonb(c)->>'welcomeEyebrow' AS "welcomeEyebrow",
				       to_jsonb(c)->>'welcomeDescription' AS "welcomeDescription"
				FROM "company" AS c WHERE c."slug" = ${slug}
			`,
			)
		: [];
	company = branding
		? {
				...branding,
				welcomeDescription: welcomeCopy?.welcomeDescription ?? null,
				welcomeEyebrow: welcomeCopy?.welcomeEyebrow ?? null,
				welcomeTitle: welcomeCopy?.welcomeTitle ?? null,
				welcomeTitleAccent: welcomeCopy?.welcomeTitleAccent ?? null,
			}
		: null;
	// Feeds the nginx product-photo preload map; a failure only costs the optimisation.
	products = company
		? await prisma.product
				.findMany({
					select: { id: true, imageUrl: true },
					where: { company: { slug }, imageUrl: { not: "" } },
				})
				.catch(error => {
					console.warn("Skipping product preload map:", error);
					return [];
				})
		: [];
} finally {
	await prisma.$disconnect();
}

if (!company) throw new Error(`Company not found: ${slug}`);

const apiUrl =
	company.apiUrl?.trim() ||
	requireBuildValue(process.env.VITE_API_URL?.trim() || null, "apiUrl or VITE_API_URL");
const logoSourceUrl = resolveBrandingAssetUrl(company.logoUrl, apiUrl);
const fontFamily = company.fontFamily?.trim() || DEFAULT_FONT_FAMILY;
const fontDisplay = company.fontDisplay?.trim() || DEFAULT_FONT_DISPLAY;
const packageName =
	company.packageName?.trim() || `com.jbmidia.${slug.toLowerCase().replace(/[^a-z0-9_]/g, "_")}`;
const siteUrl = requireBuildValue(
	company.siteUrl?.trim() || process.env.VITE_APP_URL?.trim() || null,
	"siteUrl or VITE_APP_URL",
);
const themeColors = resolveThemeColors(company.themeColors as Parameters<typeof resolveThemeColors>[0]);
for (const [name, value] of Object.entries({ apiUrl, siteUrl })) {
	const url = new URL(value);
	if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
		throw new Error(`Company "${slug}" needs a valid HTTP(S) ${name}.`);
	}
}
if (!/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageName)) {
	throw new Error(`Company "${slug}" has an invalid packageName.`);
}

stage = await mkdtemp(join(tmpdir(), "company-branding-"));
try {
	const publicDir = join(stage, "public");
	const brandingPath = join(stage, "branding.ts");
	await mkdir(publicDir, { recursive: true });
	let logoPath: string | null = null;
	let logoUrl = "";
	const logoAsset = await fetchBrandingAsset(logoSourceUrl);
	if (logoSourceUrl && logoAsset) {
		const sourceExtension = extensionFrom(logoAsset.contentType, logoSourceUrl);
		// Logos render at ~48px; uploads can be huge (e.g. 17000px, 2.5 MB), so rasterize to a bounded WebP.
		const logoFilename = sourceExtension === "svg" ? "logo.svg" : "logo.webp";
		const cdnBase = process.env.VITE_CDN_URL?.replace(/\/+$/, "");
		const servedFromCdn = !!cdnBase && logoSourceUrl.startsWith(`${cdnBase}/`);
		// CDN logos are referenced directly (resized per slot at render time); the local copy only feeds icon generation.
		logoPath = join(servedFromCdn ? stage : publicDir, logoFilename);
		await writeFile(
			logoPath,
			sourceExtension === "svg"
				? logoAsset.bytes
				: await sharp(logoAsset.bytes)
						.resize({ fit: "inside", height: 512, width: 512, withoutEnlargement: true })
						.webp({ quality: 85 })
						.toBuffer(),
		);
		logoUrl = servedFromCdn ? logoSourceUrl.split("?")[0] : `/${logoFilename}`;
	}
	await writeFile(
		join(publicDir, "branding.css"),
		createBrandingCss(themeColors, fontFamily, fontDisplay, company.fontFamilyUrl, company.fontDisplayUrl, {
			displayScale: company.fontDisplayScale,
			displayWeight: company.fontDisplayWeight,
			familyScale: company.fontFamilyScale,
			familyWeight: company.fontFamilyWeight,
		}),
	);

	await writeFile(
		brandingPath,
		`import type { ThemeColors } from "./theme-colors";\n\nexport interface Branding {\n\twelcomeEyebrow?: string | null;\n\twelcomeTitle?: string | null;\n\twelcomeTitleAccent?: string | null;\n\twelcomeDescription?: string | null;\n\tallowThemeToggle: boolean;\n\tdefaultTheme: "dark" | "light";\n\tapiUrl: string;\n\tcompanyName: string;\n\tcompanySlug: string;\n\tfontDisplay: string;\n\tfontDisplayUrl: string | null;\n\tfontFamily: string;\n\tfontFamilyUrl: string | null;\n\tfontDisplayScale?: number | null;\n\tfontDisplayWeight?: number | null;\n\tfontFamilyScale?: number | null;\n\tfontFamilyWeight?: number | null;\n\tfooterFacebookUrl?: string | null;\n\tfooterInstagramUrl?: string | null;\n\tfooterPaymentMethods?: string[];\n\tfooterSupportEmail?: string | null;\n\tfooterText: string | null;\n\tfooterWhatsApp?: string | null;\n\tga4Id: string | null;\n\tgtmId: string | null;\n\tlogoUrl: string;\n\tmobileIconUrl?: string | null;\n\tmetaPixelId: string | null;\n\tpackageName: string;\n\tsiteUrl: string;\n\tthemeColors: ThemeColors;\n\twhatsAppEnabled: boolean;\n}\n\nexport const branding: Branding = ${JSON.stringify(
			{
				allowThemeToggle: company.allowThemeToggle,
				apiUrl,
				companyName: company.name,
				companySlug: slug,
				defaultTheme: company.defaultTheme === "dark" ? "dark" : "light",
				fontDisplay,
				fontDisplayScale: company.fontDisplayScale,
				fontDisplayUrl: company.fontDisplayUrl,
				fontDisplayWeight: company.fontDisplayWeight,
				fontFamily,
				fontFamilyScale: company.fontFamilyScale,
				fontFamilyUrl: company.fontFamilyUrl,
				fontFamilyWeight: company.fontFamilyWeight,
				footerText: company.footerText,
				ga4Id: company.ga4Id,
				gtmId: company.gtmId,
				logoUrl,
				metaPixelId: company.metaPixelId,
				packageName,
				siteUrl,
				themeColors,
				welcomeDescription: company.welcomeDescription,
				welcomeEyebrow: company.welcomeEyebrow,
				welcomeTitle: company.welcomeTitle,
				welcomeTitleAccent: company.welcomeTitleAccent,
				whatsAppEnabled: false,
			},
			null,
			"\t",
		)} as Branding;\n`,
	);

	// The pre-commit type check only needs this module: skipping the rest keeps versioned files (index.html,
	// tauri.conf.json) untouched and avoids regenerating every icon.
	if (process.env.INJECT_TYPES_ONLY === "true") {
		await copyFile(brandingPath, join(FRONTEND, "src", "lib", "branding.ts"));
		await rm(stage, { force: true, recursive: true });
		process.exit(0);
	}

	/**
	 * Matches Android's adaptive icon safe zone (66dp visible circle inside a 108dp canvas), so the
	 * mark stays clear of circular/rounded masks applied by OS launchers and app stores without
	 * looking artificially shrunk.
	 */
	const LOGO_FALLBACK_ICON_PADDING = 0.19;

	const tauriConfPath = join(FRONTEND, "scripts", "defaults", "tauri.conf.template.json");
	if (existsSync(tauriConfPath)) {
		// A dedicated mobile icon is assumed to already be composed/padded by whoever uploaded it, so
		// it's used as-is (only squared, never re-padded). Without one, fall back to the general logo
		// and add safe padding automatically so it doesn't look flush against circular/rounded masks.
		let iconSourcePath: string | null = null;
		const mobileIconUrl = resolveBrandingAssetUrl(company.mobileIconUrl, apiUrl);
		const mobileIconAsset = await fetchBrandingAsset(mobileIconUrl);
		if (mobileIconUrl && mobileIconAsset) {
			const mobileIconFilename = `mobile-icon.${extensionFrom(mobileIconAsset.contentType, mobileIconUrl)}`;
			const mobileIconPath = join(publicDir, mobileIconFilename);
			await writeFile(mobileIconPath, mobileIconAsset.bytes);
			iconSourcePath = await squareIconSource(mobileIconPath, join(stage, "branding-icon-source-0.png"));
		}
		if (!iconSourcePath && logoPath) {
			iconSourcePath = await squareIconSource(
				logoPath,
				join(stage, "branding-icon-source-logo.png"),
				LOGO_FALLBACK_ICON_PADDING,
			);
		}
		if (iconSourcePath) {
			const proc = Bun.spawnSync(
				[
					join(FRONTEND, "node_modules", ".bin", "tauri"),
					"icon",
					iconSourcePath,
					"--output",
					join(stage, "icons"),
				],
				{
					cwd: FRONTEND,
					stderr: "inherit",
					stdout: "inherit",
				},
			);
			if (proc.exitCode !== 0) throw new Error("Could not generate native app icons.");

			const iconPath = join(stage, "icons", "128x128.png");
			if (!existsSync(iconPath)) throw new Error("Tauri icon generator did not produce 128x128.png.");
			await copyFile(iconPath, join(publicDir, "favicon.png"));
			await copyFile(iconPath, join(publicDir, "apple-touch-icon.png"));
		} else {
			// Do not ship icons left over from a previously branded build.
			const emptyIcon = await sharp({
				create: { background: { alpha: 0, b: 0, g: 0, r: 0 }, channels: 4, height: 128, width: 128 },
			})
				.png()
				.toBuffer();
			await writeFile(join(publicDir, "favicon.png"), emptyIcon);
			await writeFile(join(publicDir, "apple-touch-icon.png"), emptyIcon);
			const proc = Bun.spawnSync(
				[
					join(FRONTEND, "node_modules", ".bin", "tauri"),
					"icon",
					join(publicDir, "favicon.png"),
					"--output",
					join(stage, "icons"),
				],
				{ cwd: FRONTEND },
			);
			if (proc.exitCode !== 0) throw new Error("Could not generate fallback native icons.");
		}

		const conf = JSON.parse(await Bun.file(tauriConfPath).text());
		// Tauri bundle identifiers reject underscores; Android maps hyphens back to underscores.
		conf.identifier = packageName.replaceAll("_", "-");
		conf.productName = company.name || "Delivery";
		if (conf.app?.windows?.[0]) conf.app.windows[0].title = company.name || "Delivery";
		// CD picks the version to publish (scripts/next-version.ts) because the updater only offers strictly
		// newer ones; local builds keep the committed version.
		const appVersion = process.env.APP_VERSION?.trim();
		if (appVersion) {
			if (!/^\d+\.\d+\.\d+$/.test(appVersion))
				throw new Error(`APP_VERSION must be MAJOR.MINOR.PATCH, got "${appVersion}".`);
			conf.version = appVersion;
		}
		// In-app updates: only wired when the public signing key is provided (CI sets it),
		// because `createUpdaterArtifacts` fails the build without TAURI_SIGNING_PRIVATE_KEY.
		const updaterPubkey = process.env.TAURI_UPDATER_PUBKEY?.trim();
		if (updaterPubkey) {
			const cdnUrl = process.env.VITE_CDN_URL?.trim().replace(/\/+$/, "");
			if (!cdnUrl) throw new Error("TAURI_UPDATER_PUBKEY requires VITE_CDN_URL (public CDN base URL).");
			conf.bundle = { ...conf.bundle, createUpdaterArtifacts: true };
			conf.plugins = {
				...conf.plugins,
				updater: {
					// Per-company manifest the CD workflow mirrors to the media bucket after every desktop build.
					endpoints: [`${cdnUrl}/updates/${slug}/latest.json`],
					pubkey: updaterPubkey,
					windows: { installMode: "passive" },
				},
			};
		}
		await writeFile(join(stage, "tauri.conf.json"), `${JSON.stringify(conf, null, "\t")}\n`);
	}

	const indexHtml = await readFile(indexHtmlPath, "utf8");
	const initialTheme = company.defaultTheme === "dark" ? "dark" : "light";
	const updatedIndexHtml = indexHtml
		.replace(
			/<title>[^<]*<\/title>/,
			`<title>${company.name.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</title>`,
		)
		.replace(
			/document\.documentElement\.classList\.add\("(?:dark|light)"\)/,
			`document.documentElement.classList.add("${initialTheme}")`,
		)
		.replace(/https:\/\/fonts\.googleapis\.com\/css2\?[^"]+/, googleFontsUrl([fontDisplay, fontFamily]))
		// Own font files: start the download with the HTML instead of after the CSS and JS. Fonts are always CORS fetches.
		.replace(
			/(\s*)(<link rel="stylesheet" href="\/branding\.css" \/>)/,
			(_, indent: string, stylesheet: string) =>
				`${[...new Set([company.fontDisplayUrl, company.fontFamilyUrl].filter(isFontFile))]
					.map(
						url =>
							`${indent}<link rel="preload" as="font" href="${url.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}" crossorigin />`,
					)
					.join("")}${indent}${stylesheet}`,
		);
	await writeFile(join(stage, "index.html"), updatedIndexHtml);

	// Only publish after all downloads, image processing and config generation succeed.
	const targetPublic = join(FRONTEND, "public");
	await mkdir(targetPublic, { recursive: true });
	for (const name of await readdir(targetPublic)) {
		if (/^(?:logo|mobile-icon)\./.test(name)) await rm(join(targetPublic, name), { force: true });
	}
	for (const name of await readdir(publicDir)) {
		await copyFile(join(publicDir, name), join(targetPublic, name));
	}
	const targetIcons = join(FRONTEND, "src-tauri", "icons");
	await rm(targetIcons, { force: true, recursive: true });
	await cp(join(stage, "icons"), targetIcons, { recursive: true });

	await copyFile(brandingPath, join(FRONTEND, "src", "lib", "branding.ts"));
	await copyFile(join(stage, "tauri.conf.json"), join(FRONTEND, "src-tauri", "tauri.conf.json"));
	await copyFile(join(stage, "index.html"), join(FRONTEND, "index.html"));

	// Consumed by the nginx image (see frontend/Dockerfile); always written so the include never dangles.
	await mkdir(join(FRONTEND, "generated"), { recursive: true });
	await writeFile(
		join(FRONTEND, "generated", "product-preload.conf"),
		productPreloadNginxMap(products, apiUrl, process.env.VITE_CDN_URL?.trim().replace(/\/+$/, "")),
	);
} finally {
	// Temp cleanup is best-effort: Windows may still hold handles (EBUSY) and the OS reaps tmpdir.
	await rm(stage, { force: true, maxRetries: 5, recursive: true, retryDelay: 200 }).catch(error => {
		console.warn(`Could not remove temp dir ${stage}: ${error}`);
	});
}

console.log(`Injected branding for ${company.name} (${slug}).`);
