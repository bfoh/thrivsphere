CREATE TYPE "public"."ai_employee_status" AS ENUM('draft', 'on', 'paused', 'off');--> statement-breakpoint
CREATE TYPE "public"."ai_request_kind" AS ENUM('question', 'approval', 'access', 'budget', 'training', 'exception', 'blocked');--> statement-breakpoint
CREATE TYPE "public"."ai_request_state" AS ENUM('open', 'answered', 'expired', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."ai_task_state" AS ENUM('queued', 'working', 'waiting', 'done', 'not_confirmed', 'failed', 'declined', 'stopped');--> statement-breakpoint
CREATE TYPE "public"."ai_version_state" AS ENUM('draft', 'testing', 'live', 'replaced');--> statement-breakpoint
ALTER TYPE "public"."ai_outcome" ADD VALUE 'stopped';--> statement-breakpoint
CREATE TABLE "ai_employee_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"role" text NOT NULL,
	"duties" text[] DEFAULT '{}' NOT NULL,
	"instructions" text NOT NULL,
	"tools" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"knowledge" text[] DEFAULT '{}' NOT NULL,
	"model" text NOT NULL,
	"effort" text NOT NULL,
	"task_budget_cents" integer NOT NULL,
	"config_hash" text NOT NULL,
	"remote_agent_version" integer,
	"state" "ai_version_state" DEFAULT 'draft' NOT NULL,
	"author_id" uuid,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_employees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"owner_id" uuid,
	"status" "ai_employee_status" DEFAULT 'draft' NOT NULL,
	"current_version_id" uuid,
	"remote_agent_id" text,
	"monthly_budget_cents" integer DEFAULT 2500 NOT NULL,
	"weekly_item_limit" integer DEFAULT 20 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid,
	"employee_id" uuid NOT NULL,
	"kind" "ai_request_kind" NOT NULL,
	"raised_by" text NOT NULL,
	"trigger" text NOT NULL,
	"ask" text NOT NULL,
	"tried" text,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"recommended" integer,
	"if_no_answer" text DEFAULT 'stop_task' NOT NULL,
	"answer_by" timestamp with time zone NOT NULL,
	"for_developer" boolean DEFAULT false NOT NULL,
	"state" "ai_request_state" DEFAULT 'open' NOT NULL,
	"answer" jsonb,
	"answered_by" uuid,
	"answered_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"stopped_at" timestamp with time zone,
	"stopped_by" uuid,
	"stop_reason" text,
	"team_monthly_cap_cents" integer DEFAULT 4000 NOT NULL,
	"remote_environment_id" text,
	"warned_month" text,
	"warned_level" text,
	"housekept_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_task_content" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"step_id" uuid,
	"kind" text NOT NULL,
	"body" text NOT NULL,
	"purge_after" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_task_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"seq" integer GENERATED ALWAYS AS IDENTITY (sequence name "ai_task_steps_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text NOT NULL,
	"tool" text,
	"outcome" text,
	"detail" text,
	"remote_event_id" text,
	"deadline" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ai_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"set_by" uuid,
	"title" text NOT NULL,
	"brief" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"state" "ai_task_state" DEFAULT 'queued' NOT NULL,
	"state_reason" text,
	"budget_cents" integer NOT NULL,
	"cost_micro_usd" integer DEFAULT 0 NOT NULL,
	"active_seconds" integer DEFAULT 0 NOT NULL,
	"runtime" text NOT NULL,
	"session_id" text,
	"result_ref" text,
	"verified_at" timestamp with time zone,
	"verified_detail" text,
	"dry_run" boolean DEFAULT false NOT NULL,
	"lease_id" text,
	"lease_until" timestamp with time zone,
	"event_cursor" text,
	"tool_calls" integer DEFAULT 0 NOT NULL,
	"refusals" integer DEFAULT 0 NOT NULL,
	"last_event_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"remote_delete_after" timestamp with time zone,
	"remote_deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_webhook_events" (
	"id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "ai_employee_id" uuid;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "approved_by" uuid;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD COLUMN "ai_employee_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD COLUMN "ai_task_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD COLUMN "session_id" text;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD COLUMN "runtime_seconds" integer;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD COLUMN "web_searches" integer;--> statement-breakpoint
ALTER TABLE "ai_employee_versions" ADD CONSTRAINT "ai_employee_versions_employee_id_ai_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."ai_employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_employee_versions" ADD CONSTRAINT "ai_employee_versions_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_employees" ADD CONSTRAINT "ai_employees_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_employees" ADD CONSTRAINT "ai_employees_current_version_id_ai_employee_versions_id_fk" FOREIGN KEY ("current_version_id") REFERENCES "public"."ai_employee_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_employees" ADD CONSTRAINT "ai_employees_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_requests" ADD CONSTRAINT "ai_requests_task_id_ai_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ai_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_requests" ADD CONSTRAINT "ai_requests_employee_id_ai_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."ai_employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_requests" ADD CONSTRAINT "ai_requests_answered_by_users_id_fk" FOREIGN KEY ("answered_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_settings" ADD CONSTRAINT "ai_settings_stopped_by_users_id_fk" FOREIGN KEY ("stopped_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_task_content" ADD CONSTRAINT "ai_task_content_task_id_ai_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ai_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_task_content" ADD CONSTRAINT "ai_task_content_step_id_ai_task_steps_id_fk" FOREIGN KEY ("step_id") REFERENCES "public"."ai_task_steps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_task_steps" ADD CONSTRAINT "ai_task_steps_task_id_ai_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ai_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD CONSTRAINT "ai_tasks_employee_id_ai_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."ai_employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD CONSTRAINT "ai_tasks_version_id_ai_employee_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."ai_employee_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD CONSTRAINT "ai_tasks_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_employee_versions_number_uq" ON "ai_employee_versions" USING btree ("employee_id","number");--> statement-breakpoint
CREATE INDEX "ai_requests_state_idx" ON "ai_requests" USING btree ("state","answer_by");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_requests_open_trigger_uq" ON "ai_requests" USING btree ("task_id","trigger") WHERE "ai_requests"."state" = 'open';--> statement-breakpoint
CREATE INDEX "ai_requests_undelivered_idx" ON "ai_requests" USING btree ("task_id") WHERE "ai_requests"."state" = 'answered' and "ai_requests"."delivered_at" is null;--> statement-breakpoint
CREATE INDEX "ai_task_content_task_idx" ON "ai_task_content" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "ai_task_content_purge_idx" ON "ai_task_content" USING btree ("purge_after");--> statement-breakpoint
CREATE INDEX "ai_task_steps_task_idx" ON "ai_task_steps" USING btree ("task_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_task_steps_event_uq" ON "ai_task_steps" USING btree ("task_id","remote_event_id");--> statement-breakpoint
CREATE INDEX "ai_tasks_state_idx" ON "ai_tasks" USING btree ("state","updated_at");--> statement-breakpoint
CREATE INDEX "ai_tasks_employee_idx" ON "ai_tasks" USING btree ("employee_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_tasks_session_uq" ON "ai_tasks" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "ai_tasks_remote_delete_idx" ON "ai_tasks" USING btree ("remote_delete_after") WHERE "ai_tasks"."remote_deleted_at" is null;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_usage_session_uq" ON "ai_usage" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "ai_usage_employee_idx" ON "ai_usage" USING btree ("ai_employee_id","created_at");