-- AlterTable
ALTER TABLE "order" ADD COLUMN "estimatedMinMinutes" INTEGER,
ADD COLUMN "estimatedMaxMinutes" INTEGER,
ADD COLUMN "estimatedDeliveryFromAt" TIMESTAMP(3),
ADD COLUMN "estimatedDeliveryToAt" TIMESTAMP(3),
ADD COLUMN "estimatedPrepEndAt" TIMESTAMP(3);
