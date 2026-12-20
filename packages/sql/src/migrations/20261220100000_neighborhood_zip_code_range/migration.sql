-- A neighborhood covers a CEP range, not a single (street) CEP.
ALTER TABLE "neighborhood" ADD COLUMN "zipCodeStart" TEXT, ADD COLUMN "zipCodeEnd" TEXT;

-- The former single CEP becomes a one-CEP range until it is edited.
UPDATE "neighborhood" SET "zipCodeStart" = "zipCode", "zipCodeEnd" = "zipCode";

ALTER TABLE "neighborhood"
    ALTER COLUMN "zipCodeStart" SET NOT NULL,
    ALTER COLUMN "zipCodeEnd" SET NOT NULL,
    DROP COLUMN "zipCode";
