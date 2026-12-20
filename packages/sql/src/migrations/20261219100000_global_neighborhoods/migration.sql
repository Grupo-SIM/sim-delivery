-- Neighborhoods become a global catalog keyed by (state, city, name), shared by all companies.

-- AlterTable
ALTER TABLE "neighborhood" ADD COLUMN "city" TEXT, ADD COLUMN "state" TEXT;

-- Backfill the city from the owning company's oldest unit that has one.
UPDATE "neighborhood" n
SET "city" = u."city", "state" = u."state"
FROM (
    SELECT DISTINCT ON ("companyId") "companyId", "city", "state"
    FROM "unit"
    WHERE "city" IS NOT NULL AND "state" IS NOT NULL
    ORDER BY "companyId", "createdAt" ASC
) u
WHERE u."companyId" = n."companyId";

UPDATE "neighborhood" SET "city" = '', "state" = '' WHERE "city" IS NULL;

-- Merge duplicates (same city and accent/punctuation/case-insensitive name) into the oldest row.
CREATE TEMP TABLE "neighborhood_keeper" AS
SELECT n."id",
       first_value(n."id") OVER (
           PARTITION BY n."state", n."city",
               btrim(regexp_replace(
                   translate(lower(n."name"), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn'),
                   '[^a-z0-9]+', ' ', 'g'))
           ORDER BY n."createdAt", n."id"
       ) AS "keeperId"
FROM "neighborhood" n;

-- A unit linked to both a duplicate and its keeper keeps the keeper's link.
DELETE FROM "unit_neighborhood" un
USING "neighborhood_keeper" k
WHERE un."neighborhoodId" = k."id"
  AND k."id" <> k."keeperId"
  AND EXISTS (
      SELECT 1 FROM "unit_neighborhood" other
      WHERE other."unitId" = un."unitId" AND other."neighborhoodId" = k."keeperId"
  );

UPDATE "unit_neighborhood" un
SET "neighborhoodId" = k."keeperId"
FROM "neighborhood_keeper" k
WHERE un."neighborhoodId" = k."id" AND k."id" <> k."keeperId";

DELETE FROM "neighborhood" n
USING "neighborhood_keeper" k
WHERE n."id" = k."id" AND k."id" <> k."keeperId";

DROP TABLE "neighborhood_keeper";

-- AlterTable
ALTER TABLE "neighborhood" ALTER COLUMN "city" SET NOT NULL, ALTER COLUMN "state" SET NOT NULL;

-- DropForeignKey
ALTER TABLE "neighborhood" DROP CONSTRAINT "neighborhood_companyId_fkey";

-- DropIndex
DROP INDEX "neighborhood_companyId_idx";

-- DropIndex
DROP INDEX "neighborhood_companyId_name_key";

-- AlterTable
ALTER TABLE "neighborhood" DROP COLUMN "companyId";

-- CreateIndex
CREATE UNIQUE INDEX "neighborhood_state_city_name_key" ON "neighborhood"("state", "city", "name");
