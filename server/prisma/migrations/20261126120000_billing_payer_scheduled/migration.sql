-- Billing: who pays (only they open Dodo's portal) and a plan change waiting for the next billing date (docs/billing-plan.md).
ALTER TABLE "Subscription" ADD COLUMN "payerUserId" TEXT;
ALTER TABLE "Subscription" ADD COLUMN "scheduledPlan" TEXT;
ALTER TABLE "Subscription" ADD COLUMN "scheduledInterval" TEXT;
ALTER TABLE "Subscription" ADD COLUMN "scheduledAt" TIMESTAMP(3);
