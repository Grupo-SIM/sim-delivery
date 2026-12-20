-- AlterTable
ALTER TABLE "unit" ADD COLUMN     "deliveryEtaMaxMinutes" INTEGER,
ADD COLUMN     "deliveryEtaMinMinutes" INTEGER;

-- AlterTable
ALTER TABLE "unit_neighborhood" ADD COLUMN     "excluded" BOOLEAN NOT NULL DEFAULT false;

-- Exclusion units: their rows were the excluded neighborhoods and everything else used the flat fee.
UPDATE "unit_neighborhood" SET "excluded" = true
WHERE "unitId" IN (SELECT "id" FROM "unit" WHERE "neighborhoodDeliveryExclusive");

UPDATE "unit" SET "deliveryFeeFallbackEnabled" = true WHERE "neighborhoodDeliveryExclusive";

-- AlterTable
ALTER TABLE "unit" DROP COLUMN "neighborhoodDeliveryExclusive";
