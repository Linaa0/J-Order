ALTER TABLE "handovers" DROP CONSTRAINT "handovers_counts_ck";--> statement-breakpoint
ALTER TABLE "handovers" ALTER COLUMN "driver_name" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "handovers" ALTER COLUMN "driver_phone" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "handovers" ALTER COLUMN "handed_over_by_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "handovers" ADD COLUMN "status" varchar(20) DEFAULT 'HANDED_OVER' NOT NULL;--> statement-breakpoint
ALTER TABLE "handovers" ADD COLUMN "planned_by_id" integer;--> statement-breakpoint
ALTER TABLE "handovers" ADD COLUMN "handed_over_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "handovers" ADD CONSTRAINT "handovers_planned_by_id_users_id_fk" FOREIGN KEY ("planned_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
UPDATE "handovers" SET "handed_over_at" = "created_at", "planned_by_id" = "handed_over_by_id" WHERE "handed_over_at" IS NULL;--> statement-breakpoint
CREATE INDEX "handovers_status_idx" ON "handovers" USING btree ("status");--> statement-breakpoint
ALTER TABLE "handovers" ADD CONSTRAINT "handovers_status_ck" CHECK ("handovers"."status" in ('PLANNED', 'HANDED_OVER'));--> statement-breakpoint
ALTER TABLE "handovers" ADD CONSTRAINT "handovers_driver_ck" CHECK ("handovers"."status" = 'PLANNED' or ("handovers"."driver_name" is not null and "handovers"."driver_phone" is not null and "handovers"."handed_over_by_id" is not null and "handovers"."handed_over_at" is not null));--> statement-breakpoint
ALTER TABLE "handovers" ADD CONSTRAINT "handovers_counts_ck" CHECK ("handovers"."order_count" >= 0 and "handovers"."trips" > 0);