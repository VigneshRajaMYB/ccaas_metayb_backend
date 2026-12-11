CREATE TABLE "demo_bookings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"product_id" uuid NOT NULL,
	"name" varchar(120) NOT NULL,
	"email" varchar(254) NOT NULL,
	"phone" varchar(40),
	"preferred_at" timestamp with time zone NOT NULL,
	"timezone" varchar(64),
	"notes" text,
	"status" varchar(20) DEFAULT 'new' NOT NULL,
	"confirmation_sent_at" timestamp with time zone,
	"reminder_sent_at" timestamp with time zone,
	"reminder_attempts" integer DEFAULT 0 NOT NULL,
	"reminder_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_pages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"source_id" uuid NOT NULL,
	"url" text NOT NULL,
	"title" varchar(500),
	"content" text NOT NULL,
	"depth" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "live_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"product_id" uuid NOT NULL,
	"room_name" varchar(100) NOT NULL,
	"visitor_name" varchar(120) NOT NULL,
	"visitor_email" varchar(254),
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"human_request_reason" varchar(300),
	"human_requested_at" timestamp with time zone,
	"human_agent_id" uuid,
	"human_joined_at" timestamp with time zone,
	"human_last_seen_at" timestamp with time zone,
	"department_id" integer,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "live_sessions_room_name_unique" UNIQUE("room_name")
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" varchar(200) NOT NULL,
	"description" text,
	"website_url" text NOT NULL,
	"demo_auth_required" boolean DEFAULT false NOT NULL,
	"demo_login_url" text,
	"demo_auth_email" varchar(254),
	"demo_auth_password_encrypted" text,
	"knowledge_source_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "question_analytics" (
	"id" uuid PRIMARY KEY NOT NULL,
	"channel" varchar(20) DEFAULT 'api' NOT NULL,
	"live_session_id" uuid,
	"product_id" uuid,
	"department_id" integer,
	"question" text NOT NULL,
	"category" varchar(40) DEFAULT 'general' NOT NULL,
	"was_answered" boolean DEFAULT true NOT NULL,
	"needs_review" boolean DEFAULT false NOT NULL,
	"knowledge_searched" boolean DEFAULT true NOT NULL,
	"top_similarity" numeric(5, 4),
	"match_count" integer DEFAULT 0 NOT NULL,
	"answer_snippet" text,
	"asked_by" varchar(120),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ALTER COLUMN "department_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge_sources" ALTER COLUMN "department_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "agent_status" varchar(20) DEFAULT 'offline' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "agent_status_updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "agent_last_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "demo_bookings" ADD CONSTRAINT "demo_bookings_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_pages" ADD CONSTRAINT "knowledge_pages_source_id_knowledge_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."knowledge_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_human_agent_id_users_id_fk" FOREIGN KEY ("human_agent_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_department_id_department_master_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."department_master"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_knowledge_source_id_knowledge_sources_id_fk" FOREIGN KEY ("knowledge_source_id") REFERENCES "public"."knowledge_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_analytics" ADD CONSTRAINT "question_analytics_live_session_id_live_sessions_id_fk" FOREIGN KEY ("live_session_id") REFERENCES "public"."live_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_analytics" ADD CONSTRAINT "question_analytics_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_analytics" ADD CONSTRAINT "question_analytics_department_id_department_master_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."department_master"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "demo_bookings_product_idx" ON "demo_bookings" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "demo_bookings_preferred_idx" ON "demo_bookings" USING btree ("preferred_at");--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_pages_source_url_idx" ON "knowledge_pages" USING btree ("source_id","url");--> statement-breakpoint
CREATE INDEX "live_sessions_status_idx" ON "live_sessions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "live_sessions_department_status_idx" ON "live_sessions" USING btree ("department_id","status");--> statement-breakpoint
CREATE INDEX "live_sessions_human_agent_idx" ON "live_sessions" USING btree ("human_agent_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "products_name_lower_idx" ON "products" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "products_knowledge_source_idx" ON "products" USING btree ("knowledge_source_id");--> statement-breakpoint
CREATE INDEX "question_analytics_channel_idx" ON "question_analytics" USING btree ("channel");--> statement-breakpoint
CREATE INDEX "question_analytics_department_idx" ON "question_analytics" USING btree ("department_id");--> statement-breakpoint
CREATE INDEX "question_analytics_product_idx" ON "question_analytics" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "question_analytics_category_idx" ON "question_analytics" USING btree ("category");--> statement-breakpoint
CREATE INDEX "question_analytics_needs_review_idx" ON "question_analytics" USING btree ("needs_review");--> statement-breakpoint
CREATE INDEX "question_analytics_created_idx" ON "question_analytics" USING btree ("created_at");