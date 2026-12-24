CREATE TYPE "public"."ai_lesson_kind" AS ENUM('fact', 'rule', 'method');--> statement-breakpoint
CREATE TYPE "public"."ai_lesson_state" AS ENUM('proposed', 'in_force', 'retired', 'refused');--> statement-breakpoint
CREATE TABLE "ai_lesson_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lesson_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"kind" "ai_lesson_kind" NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"author_id" uuid,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_lessons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid,
	"kind" "ai_lesson_kind" DEFAULT 'rule' NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"state" "ai_lesson_state" DEFAULT 'proposed' NOT NULL,
	"proposed_by" text NOT NULL,
	"proposed_by_id" uuid,
	"source_request_id" uuid,
	"source_task_id" uuid,
	"source_quote" text,
	"current_version" integer DEFAULT 0 NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"task_id" uuid,
	"body" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_test_cases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"title" text NOT NULL,
	"input" jsonb NOT NULL,
	"checks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"origin" text NOT NULL,
	"lesson_id" uuid,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_test_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"case_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"task_id" uuid,
	"outcome" text DEFAULT 'running' NOT NULL,
	"detail" text,
	"cost_micro_usd" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "ai_employee_versions" ADD COLUMN "taught" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_employee_versions" ADD COLUMN "lesson_refs" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_lesson_versions" ADD CONSTRAINT "ai_lesson_versions_lesson_id_ai_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."ai_lessons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_lesson_versions" ADD CONSTRAINT "ai_lesson_versions_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_lessons" ADD CONSTRAINT "ai_lessons_employee_id_ai_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."ai_employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_lessons" ADD CONSTRAINT "ai_lessons_proposed_by_id_users_id_fk" FOREIGN KEY ("proposed_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_lessons" ADD CONSTRAINT "ai_lessons_source_request_id_ai_requests_id_fk" FOREIGN KEY ("source_request_id") REFERENCES "public"."ai_requests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_lessons" ADD CONSTRAINT "ai_lessons_source_task_id_ai_tasks_id_fk" FOREIGN KEY ("source_task_id") REFERENCES "public"."ai_tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_lessons" ADD CONSTRAINT "ai_lessons_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_notes" ADD CONSTRAINT "ai_notes_employee_id_ai_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."ai_employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_notes" ADD CONSTRAINT "ai_notes_task_id_ai_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ai_tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_test_cases" ADD CONSTRAINT "ai_test_cases_employee_id_ai_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."ai_employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_test_cases" ADD CONSTRAINT "ai_test_cases_lesson_id_ai_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."ai_lessons"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_test_cases" ADD CONSTRAINT "ai_test_cases_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_test_runs" ADD CONSTRAINT "ai_test_runs_case_id_ai_test_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."ai_test_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_test_runs" ADD CONSTRAINT "ai_test_runs_version_id_ai_employee_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."ai_employee_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_test_runs" ADD CONSTRAINT "ai_test_runs_task_id_ai_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ai_tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_lesson_versions_number_uq" ON "ai_lesson_versions" USING btree ("lesson_id","number");--> statement-breakpoint
CREATE INDEX "ai_lessons_state_idx" ON "ai_lessons" USING btree ("state","updated_at");--> statement-breakpoint
CREATE INDEX "ai_lessons_employee_idx" ON "ai_lessons" USING btree ("employee_id");--> statement-breakpoint
CREATE INDEX "ai_notes_employee_idx" ON "ai_notes" USING btree ("employee_id","expires_at");--> statement-breakpoint
CREATE INDEX "ai_test_cases_employee_idx" ON "ai_test_cases" USING btree ("employee_id");--> statement-breakpoint
CREATE INDEX "ai_test_runs_version_idx" ON "ai_test_runs" USING btree ("version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_test_runs_task_uq" ON "ai_test_runs" USING btree ("task_id");