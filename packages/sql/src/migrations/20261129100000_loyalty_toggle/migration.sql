-- AlterTable
ALTER TABLE "company" ADD COLUMN "loyaltyEnabled" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "unit" ADD COLUMN "loyaltyEnabled" BOOLEAN NOT NULL DEFAULT false;
