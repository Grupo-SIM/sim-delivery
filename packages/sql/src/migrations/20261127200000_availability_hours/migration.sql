-- Optional daily availability window (local "HH:mm") for products, categories and tags. Null = unit opening/closing time.
ALTER TABLE "product" ADD COLUMN "availableFrom" TEXT, ADD COLUMN "availableUntil" TEXT;
ALTER TABLE "category" ADD COLUMN "availableFrom" TEXT, ADD COLUMN "availableUntil" TEXT;
ALTER TABLE "tag" ADD COLUMN "availableFrom" TEXT, ADD COLUMN "availableUntil" TEXT;
