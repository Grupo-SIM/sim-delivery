-- AlterTable
ALTER TABLE "unit" ADD COLUMN     "neighborhoodDeliveryEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "neighborhood" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "zipCode" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "neighborhood_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "unit_neighborhood" (
    "id" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "neighborhoodId" TEXT NOT NULL,
    "fee" INTEGER NOT NULL,
    "etaMinutes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "unit_neighborhood_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "neighborhood_companyId_idx" ON "neighborhood"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "neighborhood_companyId_name_key" ON "neighborhood"("companyId", "name");

-- CreateIndex
CREATE INDEX "unit_neighborhood_neighborhoodId_idx" ON "unit_neighborhood"("neighborhoodId");

-- CreateIndex
CREATE UNIQUE INDEX "unit_neighborhood_unitId_neighborhoodId_key" ON "unit_neighborhood"("unitId", "neighborhoodId");

-- AddForeignKey
ALTER TABLE "neighborhood" ADD CONSTRAINT "neighborhood_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unit_neighborhood" ADD CONSTRAINT "unit_neighborhood_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "unit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unit_neighborhood" ADD CONSTRAINT "unit_neighborhood_neighborhoodId_fkey" FOREIGN KEY ("neighborhoodId") REFERENCES "neighborhood"("id") ON DELETE CASCADE ON UPDATE CASCADE;
