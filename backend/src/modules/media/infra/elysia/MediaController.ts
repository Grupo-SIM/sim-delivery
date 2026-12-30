import Elysia, { t } from "elysia";
import { MediaErrors } from "@/modules/media/errors";
import {
	contentFilename,
	isContentFilename,
	isValidImage,
	OPTIMIZABLE_EXTENSIONS,
	optimizeOriginal,
	resizeToWebp,
	snapVariantWidth,
	UNTOUCHED_ASSETS,
	variantFilename,
	variantFilenames,
} from "@/modules/media/services/ImageVariants";
import { CompanyScopeGuard } from "@/modules/users/guards";
import { DomainError } from "@/shared/errors";
import { GlobalPlugin } from "@/shared/infra/elysia/global";
import { MediaGalleryQuery, MediaGalleryReturn } from "../../dtos";
import { ListMediaGallery, RegisterMediaAsset, RemoveMediaAsset } from "../../useCases";

const imageTypes = ["image/avif", "image/jpeg", "image/png", "image/webp"];
const fontTypes = ["font/otf", "font/ttf", "font/woff", "font/woff2"];
const whatsAppAttachmentTypes = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const assetTypes = {
	banner: imageTypes,
	"font-display": fontTypes,
	"font-family": fontTypes,
	logo: imageTypes,
	"mobile-icon": imageTypes,
	product: imageTypes,
	promotion: imageTypes,
	unit: imageTypes,
	whatsapp: whatsAppAttachmentTypes,
} as const;

const extensionByType: Record<string, string> = {
	"application/pdf": "pdf",
	"font/otf": "otf",
	"font/ttf": "ttf",
	"font/woff": "woff",
	"font/woff2": "woff2",
	"image/avif": "avif",
	"image/jpeg": "jpg",
	"image/png": "png",
	"image/webp": "webp",
};

const UploadReturn = t.Object({ url: t.String({ format: "uri" }) });
const Filename = t.String({
	pattern:
		"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(avif|jpg|otf|pdf|png|ttf|webp|woff|woff2)$",
});
const Asset = t.Union([
	t.Literal("banner"),
	t.Literal("font-display"),
	t.Literal("font-family"),
	t.Literal("logo"),
	t.Literal("mobile-icon"),
	t.Literal("product"),
	t.Literal("promotion"),
	t.Literal("unit"),
	t.Literal("whatsapp"),
]);

const knownVariants = new Set<string>();
const pendingVariants = new Map<string, Promise<void>>();

export const MediaController = new Elysia({ prefix: "/media" })
	.use(GlobalPlugin)
	.decorate(({ prisma, ...injected }) => ({
		...injected,
		listMediaGallery: new ListMediaGallery(prisma),
		prisma,
		registerMediaAsset: new RegisterMediaAsset(prisma),
		removeMediaAsset: new RemoveMediaAsset(prisma),
	}))
	.get(
		"/gallery",
		async ({ listMediaGallery, query, request }) => {
			const scope = await CompanyScopeGuard.execute(request.headers);
			CompanyScopeGuard.authorize(scope, "menu", "read");
			return listMediaGallery.execute(scope.companyId, query);
		},
		{ query: MediaGalleryQuery, response: MediaGalleryReturn },
	)
	.get(
		"/:filename",
		async ({ params, query, redirect, set, storageProvider }) => {
			const extension = params.filename.split(".").pop() ?? "";
			if (!query.width || !OPTIMIZABLE_EXTENSIONS.includes(extension)) {
				return redirect(storageProvider.getUrl(params.filename));
			}

			const variant = variantFilename(params.filename, snapVariantWidth(query.width));
			if (!knownVariants.has(variant)) {
				let pending = pendingVariants.get(variant);
				if (!pending) {
					pending = (async () => {
						const existing = await fetch(storageProvider.getUrl(variant), { method: "HEAD" }).catch(
							() => null,
						);
						if (!existing?.ok) {
							const original = await fetch(storageProvider.getUrl(params.filename));
							if (!original.ok) throw new Error("Media not found");

							await storageProvider.uploadFile({
								buffer: await resizeToWebp(
									new Uint8Array(await original.arrayBuffer()),
									snapVariantWidth(query.width as number),
								),
								contentType: "image/webp",
								filename: variant,
							});
						}
						knownVariants.add(variant);
					})().finally(() => pendingVariants.delete(variant));
					pendingVariants.set(variant, pending);
				}

				try {
					await pending;
				} catch {
					// Never break an <img>: fall back to the untouched original.
					return redirect(storageProvider.getUrl(params.filename));
				}
			}

			// The redirect is cached for a day, so the presigned URL must outlive that cache (default expiry is 1h).
			set.headers["cache-control"] = "public, max-age=86400";
			return redirect(storageProvider.getUrl(variant, { expiresIn: 60 * 60 * 24 * 3 }));
		},
		{
			params: t.Object({ filename: Filename }),
			query: t.Object({ width: t.Optional(t.Numeric({ maximum: 4000, minimum: 16 })) }),
		},
	)
	.post(
		"/:asset",
		async ({ body, params, registerMediaAsset, request, storageProvider }) => {
			const scope = await CompanyScopeGuard.execute(request.headers);
			CompanyScopeGuard.authorize(
				scope,
				["product", "promotion"].includes(params.asset)
					? "menu"
					: ["unit", "banner"].includes(params.asset)
						? "units"
						: "branding",
				"update",
			);

			const file = body.file;
			const extension = extensionByType[file.type];
			if (!assetTypes[params.asset].includes(file.type as never) || !extension) {
				throw new DomainError(MediaErrors.UNSUPPORTED_MEDIA_TYPE);
			}

			const raw = new Uint8Array(await file.arrayBuffer());
			if (imageTypes.includes(file.type) && !(await isValidImage(raw)))
				throw new DomainError(MediaErrors.INVALID_IMAGE);
			const optimize = imageTypes.includes(file.type) && !UNTOUCHED_ASSETS.includes(params.asset);
			const buffer = optimize ? await optimizeOriginal(raw) : raw;
			const filename = contentFilename(buffer, optimize ? "webp" : extension);
			const cdnUrl = process.env.CDN_URL?.replace(/\/+$/, "");
			const url = cdnUrl ? `${cdnUrl}/${filename}` : new URL(`/media/${filename}`, process.env.API_URL).href;
			// Register before touching storage so the cleanup sweep never deletes bytes another upload is reusing.
			// Fonts and WhatsApp attachments are not gallery material (the latter are referenced from JSON).
			if (imageTypes.includes(file.type) && params.asset !== "whatsapp") {
				await registerMediaAsset.execute(scope.companyId, url);
			}
			// Identical bytes always map to the same name: skip the upload when it already exists.
			const existing = await fetch(storageProvider.getUrl(filename), { method: "HEAD" }).catch(() => null);
			if (!existing?.ok) {
				await storageProvider.uploadFile({
					buffer,
					contentType: optimize ? "image/webp" : file.type,
					filename,
				});
			}

			return { url };
		},
		{
			body: t.Object({ file: t.File({ maxSize: "10m" }) }),
			params: t.Object({ asset: Asset }),
			response: UploadReturn,
		},
	)
	.delete(
		"/:asset/:filename",
		async ({ params, removeMediaAsset, request, storageProvider }) => {
			const scope = await CompanyScopeGuard.execute(request.headers);
			CompanyScopeGuard.authorize(
				scope,
				["product", "promotion"].includes(params.asset)
					? "menu"
					: ["unit", "banner"].includes(params.asset)
						? "units"
						: "branding",
				"update",
			);

			// Content-addressed files may be referenced by other records; only legacy random names are deleted.
			if (isContentFilename(params.filename)) return { ok: true };

			if (!(await removeMediaAsset.execute(scope.companyId, params.filename))) return { ok: true };
			await storageProvider.deleteFile(params.filename);
			await Promise.all(
				variantFilenames(params.filename).map(variant =>
					storageProvider.deleteFile(variant).catch(() => undefined),
				),
			);
			return { ok: true };
		},
		{
			params: t.Object({ asset: Asset, filename: Filename }),
			response: t.Object({ ok: t.Boolean() }),
		},
	);
