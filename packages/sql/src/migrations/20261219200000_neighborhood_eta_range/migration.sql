-- Neighborhood delivery time becomes a min/max range, like distance zones.

-- AlterTable
ALTER TABLE "unit_neighborhood" ADD COLUMN "etaMinMinutes" INTEGER, ADD COLUMN "etaMaxMinutes" INTEGER;

UPDATE "unit_neighborhood" SET "etaMinMinutes" = "etaMinutes", "etaMaxMinutes" = "etaMinutes" WHERE "etaMinutes" > 0;

-- AlterTable
ALTER TABLE "unit_neighborhood" DROP COLUMN "etaMinutes";
