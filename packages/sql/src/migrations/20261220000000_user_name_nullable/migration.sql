-- AlterTable
ALTER TABLE "user" ALTER COLUMN "name" DROP NOT NULL;

-- Phone-OTP sign-ups stored the phone number as name; clear it so the UI shows its default.
UPDATE "user" SET "name" = NULL WHERE "name" = "phoneNumber" OR "name" ~ '^\+?[0-9]+$';
