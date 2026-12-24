CREATE TABLE "ai_duties" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"title" text NOT NULL,
	"brief" jsonb NOT NULL,
	"schedule" jsonb NOT NULL,
	"budget_cents" integer NOT NULL,
	"next_run_at" timestamp with time zone NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"last_note" text,
	"last_run_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"body" jsonb NOT NULL,
	"for_user" uuid,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_employee_versions" ADD COLUMN "changes" jsonb;--> statement-breakpoint
ALTER TABLE "ai_employees" ADD COLUMN "template_key" text;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "duty_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_duties" ADD CONSTRAINT "ai_duties_employee_id_ai_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."ai_employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_duties" ADD CONSTRAINT "ai_duties_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_reports" ADD CONSTRAINT "ai_reports_task_id_ai_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ai_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_reports" ADD CONSTRAINT "ai_reports_employee_id_ai_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."ai_employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_reports" ADD CONSTRAINT "ai_reports_for_user_users_id_fk" FOREIGN KEY ("for_user") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_duties_due_idx" ON "ai_duties" USING btree ("next_run_at") WHERE "ai_duties"."active";--> statement-breakpoint
CREATE INDEX "ai_duties_employee_idx" ON "ai_duties" USING btree ("employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_reports_task_uq" ON "ai_reports" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "ai_reports_for_idx" ON "ai_reports" USING btree ("for_user","created_at");--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD CONSTRAINT "ai_tasks_duty_id_ai_duties_id_fk" FOREIGN KEY ("duty_id") REFERENCES "public"."ai_duties"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_employees_name_uq" ON "ai_employees" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "ai_tasks_duty_idx" ON "ai_tasks" USING btree ("duty_id","created_at");--> statement-breakpoint
-- The AI employee hired before this column existed came from the content assistant template.
UPDATE "ai_employees" SET "template_key" = 'content_assistant' WHERE "template_key" IS NULL AND "name" = 'Content assistant';
