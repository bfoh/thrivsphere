CREATE TABLE "ai_media_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"hash" text NOT NULL,
	"remote_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_media_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"post_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"shape" text NOT NULL,
	"blob_path" text NOT NULL,
	"sha256" text NOT NULL,
	"bytes" integer NOT NULL,
	"millis" integer NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"score_path" text,
	"final_path" text,
	"final_sha256" text,
	"final_bytes" integer,
	"mixed_at" timestamp with time zone,
	"checks" jsonb NOT NULL,
	"delete_after" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_media_posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"brief" text,
	"script" jsonb NOT NULL,
	"script_hash" text NOT NULL,
	"state" text DEFAULT 'script' NOT NULL,
	"note" text,
	"proposed_by_task" uuid,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"approved_hash" text,
	"narration" jsonb,
	"video_task_id" uuid,
	"session_files" jsonb,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_media_files" ADD CONSTRAINT "ai_media_files_post_id_ai_media_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."ai_media_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_media_files" ADD CONSTRAINT "ai_media_files_task_id_ai_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ai_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_media_posts" ADD CONSTRAINT "ai_media_posts_proposed_by_task_ai_tasks_id_fk" FOREIGN KEY ("proposed_by_task") REFERENCES "public"."ai_tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_media_posts" ADD CONSTRAINT "ai_media_posts_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_media_posts" ADD CONSTRAINT "ai_media_posts_video_task_id_ai_tasks_id_fk" FOREIGN KEY ("video_task_id") REFERENCES "public"."ai_tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_media_posts" ADD CONSTRAINT "ai_media_posts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_media_assets_name_uq" ON "ai_media_assets" USING btree ("kind","name");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_media_files_task_shape_uq" ON "ai_media_files" USING btree ("task_id","shape");--> statement-breakpoint
CREATE INDEX "ai_media_files_post_idx" ON "ai_media_files" USING btree ("post_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_media_files_delete_idx" ON "ai_media_files" USING btree ("delete_after");--> statement-breakpoint
CREATE INDEX "ai_media_posts_state_idx" ON "ai_media_posts" USING btree ("state","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_media_posts_task_uq" ON "ai_media_posts" USING btree ("video_task_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_test_cases_seed_uq" ON "ai_test_cases" USING btree ("employee_id","title") WHERE "ai_test_cases"."origin" = 'seed';