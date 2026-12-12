-- Per-unit override of the product's daily availability window (docs/05).
ALTER TABLE "unit_product" ADD COLUMN "windowOverridden" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "availableFrom" TEXT, ADD COLUMN "availableUntil" TEXT;
