/**
 * One-off: deletes every object in the S3 bucket (under S3_PREFIX) that nothing in the database references.
 *
 * A file counts as referenced when its filename (or the base file of a resized variant) appears in:
 *   - `media_usage` (every image column of the schema) or `media_asset` (gallery registry), or
 *   - the free-form places the view cannot see: company JSON templates/theme, WhatsApp attachments, user avatars.
 * Objects modified less than --min-age-hours ago (default 24) are kept, so uploads not saved yet survive.
 * Keys outside S3_PREFIX's top level (nested "folders") are never touched.
 *
 * Dry run by default; --execute deletes from the bucket. The DB read is the source of truth, so check
 * DATABASE_URL points at the database that matches the bucket before running with --execute!
 *
 *   bun ./scripts/delete-orphan-s3-files.ts [--execute] [--min-age-hours=24]
 */
import { S3Client } from "bun";
import { variantFilenames } from "../src/modules/media/services/ImageVariants";
import { prisma } from "../src/shared/infra/sql";

const CONCURRENCY = 8;
const CHUNK_SIZE = 500;

const execute = process.argv.includes("--execute");
const minAgeArg = process.argv.find(arg => arg.startsWith("--min-age-hours="))?.split("=")[1];
const minAgeHours = minAgeArg === undefined ? 24 : Number(minAgeArg);
if (!Number.isFinite(minAgeHours) || minAgeHours < 0) throw new Error("--min-age-hours must be a non-negative number");

const prefix = process.env.S3_PREFIX?.replace(/^\/+|\/+$/g, "");
const keyPrefix = prefix ? `${prefix}/` : "";
const s3 = new S3Client();

console.info(
	`bucket ${process.env.S3_BUCKET ?? "(default)"}, prefix "${keyPrefix}", db host ${new URL(process.env.DATABASE_URL ?? "postgres://unset").host}`,
);

// 1. Everything in the bucket.
const objects: { filename: string; key: string; lastModified: number }[] = [];
let skippedNested = 0;
let token: string | undefined;
do {
	const response = await s3.list({ continuationToken: token, maxKeys: 1000, prefix: keyPrefix || undefined });
	for (const object of response.contents ?? []) {
		const filename = object.key.slice(keyPrefix.length);
		if (!filename || object.key.endsWith("/")) continue;
		if (filename.includes("/")) {
			skippedNested++;
			continue;
		}
		objects.push({ filename, key: object.key, lastModified: object.lastModified ? Date.parse(object.lastModified) : 0 });
	}
	token = response.isTruncated ? response.nextContinuationToken : undefined;
} while (token);

// 2. Filenames referenced by structured columns, expanded with their resized variants.
const rows = await prisma.$queryRawUnsafe<{ filename: string | null }[]>(
	`SELECT media_filename("url") AS "filename" FROM "media_usage" UNION SELECT "filename" FROM "media_asset"`,
);
const referenced = new Set<string>();
for (const { filename } of rows) {
	if (!filename) continue;
	referenced.add(filename);
	for (const variant of variantFilenames(filename)) referenced.add(variant);
}
// Refuse to run against an empty/wrong database: it would classify the whole bucket as orphaned.
if (referenced.size === 0) throw new Error("No media references found in the database; refusing to continue.");

// 3. Candidates = not structurally referenced; then drop those mentioned in free-form columns.
const cutoff = Date.now() - minAgeHours * 60 * 60 * 1_000;
const tooRecent = objects.filter(object => !referenced.has(object.filename) && object.lastModified > cutoff).length;
let candidates = objects.filter(object => !referenced.has(object.filename) && object.lastModified <= cutoff);

// Match on the stem (no extension, no `-w<width>` suffix) so a variant is kept when only its base is mentioned.
const stemOf = (filename: string) => filename.replace(/\.[^.]+$/, "").replace(/-w\d+$/, "");
const hiddenStems = new Set<string>();
for (let index = 0; index < candidates.length; index += CHUNK_SIZE) {
	const names = [...new Set(candidates.slice(index, index + CHUNK_SIZE).map(object => stemOf(object.filename)))];
	const found = await prisma.$queryRawUnsafe<{ filename: string }[]>(
		`SELECT f AS "filename" FROM unnest($1::text[]) AS f WHERE
			EXISTS (SELECT 1 FROM "company" c WHERE strpos(concat_ws(' ', c."receiptTemplate"::text, c."themeColors"::text,
				c."orderStatusWhatsAppTemplates"::text, c."orderStatusEmailTemplates"::text), f) > 0)
			OR EXISTS (SELECT 1 FROM "whatsapp_notification" n WHERE strpos(n."attachments"::text, f) > 0)
			OR EXISTS (SELECT 1 FROM "user" u WHERE strpos(u."image", f) > 0)`,
		names,
	);
	for (const { filename } of found) hiddenStems.add(filename);
}
const hidden = candidates.filter(object => hiddenStems.has(stemOf(object.filename)));
candidates = candidates.filter(object => !hiddenStems.has(stemOf(object.filename)));

console.info(
	`${objects.length} object(s) in bucket, ${objects.length - candidates.length - tooRecent - hidden.length} referenced, ` +
		`${hidden.length} referenced by free-form columns, ${tooRecent} unreferenced but newer than ${minAgeHours}h, ` +
		`${skippedNested} nested key(s) ignored`,
);
console.info(`${candidates.length} orphan(s) to delete${execute ? "" : " (dry run)"}`);

// 4. Delete.
let deleted = 0;
let failed = 0;
const queue = [...candidates];
async function worker() {
	for (let object = queue.shift(); object; object = queue.shift()) {
		if (!execute) {
			console.info(`would delete ${object.key}`);
			continue;
		}
		try {
			await s3.delete(object.key);
			deleted++;
			console.info(`deleted ${object.key}`);
		} catch (error) {
			failed++;
			console.error(`failed ${object.key}:`, error instanceof Error ? error.message : error);
		}
	}
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));

console.info(`deleted ${deleted}, failed ${failed}`);
if (!execute) console.info("Dry-run concluído. Confira DATABASE_URL e o bucket, e use --execute somente após conferir a lista.");
if (failed) process.exitCode = 2;
await prisma.$disconnect();
