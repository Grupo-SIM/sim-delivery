-- Last time the session was WORKING; lets the UI warn about a disconnection only for sessions that once connected.
ALTER TABLE "company_whatsapp_connection" ADD COLUMN "lastConnectedAt" TIMESTAMP(3);
ALTER TABLE "unit_whatsapp_connection" ADD COLUMN "lastConnectedAt" TIMESTAMP(3);

UPDATE "company_whatsapp_connection" SET "lastConnectedAt" = COALESCE("lastSyncedAt", "updatedAt") WHERE "connectedPhone" IS NOT NULL;
UPDATE "unit_whatsapp_connection" SET "lastConnectedAt" = COALESCE("lastSyncedAt", "updatedAt") WHERE "connectedPhone" IS NOT NULL;
