-- The CEP range is optional: a neighborhood without one is matched by name only.
ALTER TABLE "neighborhood"
    ALTER COLUMN "zipCodeStart" DROP NOT NULL,
    ALTER COLUMN "zipCodeEnd" DROP NOT NULL;
