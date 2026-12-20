-- CreateTable
CREATE TABLE "order_draft" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "userId" TEXT,
    "payload" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "claimedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_draft_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "order_draft_companyId_idx" ON "order_draft"("companyId");

-- CreateIndex
CREATE INDEX "order_draft_expiresAt_idx" ON "order_draft"("expiresAt");

-- AddForeignKey
ALTER TABLE "order_draft" ADD CONSTRAINT "order_draft_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_draft" ADD CONSTRAINT "order_draft_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
