CREATE TABLE "handovers" (
	"id" serial PRIMARY KEY NOT NULL,
	"reference" varchar(30) NOT NULL,
	"delivery_way" varchar(20) NOT NULL,
	"driver_name" varchar(120) NOT NULL,
	"driver_phone" varchar(30) NOT NULL,
	"vehicle_plate" varchar(30),
	"notes" text,
	"order_count" integer NOT NULL,
	"total_weight_kg" numeric(12, 3) NOT NULL,
	"trips" integer DEFAULT 1 NOT NULL,
	"special_case" boolean DEFAULT false NOT NULL,
	"handed_over_by_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "handovers_reference_unique" UNIQUE("reference"),
	CONSTRAINT "handovers_way_ck" CHECK ("handovers"."delivery_way" in ('CYCLE', 'TRUCK_SMALL', 'TRUCK_LARGE')),
	CONSTRAINT "handovers_counts_ck" CHECK ("handovers"."order_count" > 0 and "handovers"."trips" > 0)
);
--> statement-breakpoint
CREATE TABLE "order_problems" (
	"id" serial PRIMARY KEY NOT NULL,
	"order_id" integer NOT NULL,
	"category" varchar(30) NOT NULL,
	"description" text NOT NULL,
	"reported_by_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"outcome" varchar(20),
	"resolution" text,
	"resolved_by_id" integer,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "order_problems_category_ck" CHECK ("order_problems"."category" in ('NOT_RECEIVED', 'WRONG_ITEMS', 'DAMAGED_OR_LEAKING', 'LATE', 'OTHER')),
	CONSTRAINT "order_problems_outcome_ck" CHECK ("order_problems"."outcome" is null or "order_problems"."outcome" in ('RESOLVED', 'REDELIVER'))
);
--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "status" SET DEFAULT 'NEW';--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "delivery_area" varchar(10) DEFAULT 'KIGALI' NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "delivery_way" varchar(20);--> statement-breakpoint
UPDATE "orders" SET "delivery_area" = 'OUTSIDE' WHERE "delivery_district" IS NOT NULL AND lower("delivery_district") NOT SIMILAR TO '%(gasabo|kicukiro|nyarugenge)%';--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "handover_id" integer;--> statement-breakpoint
ALTER TABLE "handovers" ADD CONSTRAINT "handovers_handed_over_by_id_users_id_fk" FOREIGN KEY ("handed_over_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_problems" ADD CONSTRAINT "order_problems_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_problems" ADD CONSTRAINT "order_problems_reported_by_id_users_id_fk" FOREIGN KEY ("reported_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_problems" ADD CONSTRAINT "order_problems_resolved_by_id_users_id_fk" FOREIGN KEY ("resolved_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "handovers_created_idx" ON "handovers" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "order_problems_order_idx" ON "order_problems" USING btree ("order_id");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_handover_id_handovers_id_fk" FOREIGN KEY ("handover_id") REFERENCES "public"."handovers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "orders_handover_idx" ON "orders" USING btree ("handover_id");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_delivery_area_ck" CHECK ("orders"."delivery_area" in ('KIGALI', 'OUTSIDE'));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_delivery_way_ck" CHECK ("orders"."delivery_way" is null or "orders"."delivery_way" in ('CYCLE', 'TRUCK_SMALL', 'TRUCK_LARGE'));