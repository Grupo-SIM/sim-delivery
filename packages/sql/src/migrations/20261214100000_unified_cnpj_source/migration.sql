-- One document source for orders and withdrawals. COMPANY wins when either old setting was COMPANY.
ALTER TABLE "company" ADD COLUMN "cnpjSource" TEXT NOT NULL DEFAULT 'UNIT';

UPDATE "company" SET "cnpjSource" = 'COMPANY' WHERE "orderCnpjSource" = 'COMPANY' OR "withdrawalCnpjSource" = 'COMPANY';

ALTER TABLE "company" DROP CONSTRAINT "company_order_cnpj_source_check",
 DROP CONSTRAINT "company_withdrawal_cnpj_source_check",
 DROP COLUMN "orderCnpjSource",
 DROP COLUMN "withdrawalCnpjSource",
 ADD CONSTRAINT "company_cnpj_source_check" CHECK ("cnpjSource" IN ('UNIT', 'COMPANY'));
