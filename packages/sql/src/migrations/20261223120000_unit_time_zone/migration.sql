-- AlterTable
ALTER TABLE "unit" ADD COLUMN "timeZone" TEXT NOT NULL DEFAULT 'America/Sao_Paulo';

-- Acre (UTC-5) units
UPDATE "unit" SET "timeZone" = 'America/Rio_Branco' WHERE upper(trim("state")) IN ('AC', 'ACRE');
-- Amazonas (UTC-4) units
UPDATE "unit" SET "timeZone" = 'America/Manaus' WHERE upper(trim("state")) IN ('AM', 'AMAZONAS', 'RO', 'RONDONIA', 'RORAIMA', 'RR');
-- Mato Grosso / Mato Grosso do Sul (UTC-4) units
UPDATE "unit" SET "timeZone" = 'America/Cuiaba' WHERE upper(trim("state")) IN ('MT', 'MS');
