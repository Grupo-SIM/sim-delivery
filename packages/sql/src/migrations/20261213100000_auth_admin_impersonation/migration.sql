-- Better Auth admin plugin: superAdmin impersonation of customers.
ALTER TABLE "user" ADD COLUMN "banned" BOOLEAN DEFAULT false, ADD COLUMN "banReason" TEXT, ADD COLUMN "banExpires" TIMESTAMP(3);
ALTER TABLE "session" ADD COLUMN "impersonatedBy" TEXT;
