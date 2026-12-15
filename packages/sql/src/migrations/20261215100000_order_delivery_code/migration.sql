-- 4-digit code the customer tells the courier to confirm who receives the order (informal check).
ALTER TABLE "order" ADD COLUMN "deliveryCode" TEXT;

UPDATE "order" SET "deliveryCode" = LPAD(FLOOR(RANDOM() * 10000)::INT::TEXT, 4, '0');

ALTER TABLE "order" ALTER COLUMN "deliveryCode" SET NOT NULL,
 ADD CONSTRAINT "order_delivery_code_check" CHECK ("deliveryCode" ~ '^[0-9]{4}$');
