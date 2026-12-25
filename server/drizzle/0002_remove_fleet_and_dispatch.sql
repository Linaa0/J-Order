ALTER TABLE "deliveries" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "delivery_group_orders" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "delivery_groups" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "delivery_issues" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "delivery_status_history" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "delivery_stops" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "driver_locations" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "drivers" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "truck_maintenance" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "trucks" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "deliveries" CASCADE;--> statement-breakpoint
DROP TABLE "delivery_group_orders" CASCADE;--> statement-breakpoint
DROP TABLE "delivery_groups" CASCADE;--> statement-breakpoint
DROP TABLE "delivery_issues" CASCADE;--> statement-breakpoint
DROP TABLE "delivery_status_history" CASCADE;--> statement-breakpoint
DROP TABLE "delivery_stops" CASCADE;--> statement-breakpoint
DROP TABLE "driver_locations" CASCADE;--> statement-breakpoint
DROP TABLE "drivers" CASCADE;--> statement-breakpoint
DROP TABLE "truck_maintenance" CASCADE;--> statement-breakpoint
DROP TABLE "trucks" CASCADE;--> statement-breakpoint
ALTER TABLE "orders" DROP CONSTRAINT "orders_classification_ck";--> statement-breakpoint
ALTER TABLE "orders" DROP CONSTRAINT "orders_status_ck";--> statement-breakpoint
ALTER TABLE "orders" DROP COLUMN "classification";--> statement-breakpoint
-- Map the old dispatch-based statuses onto the new sales → finance → store → customer flow
UPDATE "orders" SET "status" = 'NEW' WHERE "status" IN ('PENDING', 'UNDER_REVIEW');--> statement-breakpoint
UPDATE "orders" SET "status" = CASE WHEN "payment_status" = 'PAID' THEN 'READY_AT_STORE' ELSE 'AWAITING_PAYMENT' END WHERE "status" IN ('APPROVED', 'PROCESSING', 'READY_FOR_DISPATCH', 'ASSIGNED');--> statement-breakpoint
UPDATE "orders" SET "status" = 'ON_THE_WAY' WHERE "status" = 'OUT_FOR_DELIVERY';--> statement-breakpoint
UPDATE "orders" SET "status" = 'PROBLEM_REPORTED' WHERE "status" = 'FAILED_DELIVERY';--> statement-breakpoint
UPDATE "orders" SET "status" = 'CANCELLED' WHERE "status" = 'REJECTED';--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_status_ck" CHECK ("orders"."status" in ('NEW', 'AWAITING_PAYMENT', 'READY_AT_STORE', 'ON_THE_WAY', 'DELIVERED', 'PROBLEM_REPORTED', 'RESOLVED', 'CANCELLED'));