-- Tracks whether the coupon use was already returned when the order was cancelled.
ALTER TABLE "order" ADD COLUMN "couponReturnedAt" TIMESTAMP(3);
