CREATE TABLE "ai_media_outputs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"post_id" uuid NOT NULL,
	"platform" text NOT NULL,
	"account" text,
	"file_id" uuid,
	"file_sha256" text NOT NULL,
	"caption" text NOT NULL,
	"title" text,
	"visibility" text,
	"ai_label" boolean NOT NULL,
	"approved_hash" text NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone NOT NULL,
	"send_at" timestamp with time zone NOT NULL,
	"state" text DEFAULT 'approved' NOT NULL,
	"started_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"remote_id" text,
	"remote_url" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_settings" ADD COLUMN "weekly_posts_cap" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_media_outputs" ADD CONSTRAINT "ai_media_outputs_post_id_ai_media_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."ai_media_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_media_outputs" ADD CONSTRAINT "ai_media_outputs_file_id_ai_media_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."ai_media_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_media_outputs" ADD CONSTRAINT "ai_media_outputs_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_media_outputs_post_idx" ON "ai_media_outputs" USING btree ("post_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_media_outputs_due_idx" ON "ai_media_outputs" USING btree ("state","send_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_media_outputs_once_uq" ON "ai_media_outputs" USING btree ("post_id","platform","file_sha256") WHERE "ai_media_outputs"."state" in ('approved', 'sending', 'unsure', 'sent', 'handed_over');