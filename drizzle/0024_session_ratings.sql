CREATE TYPE "public"."review_name_style" AS ENUM('first_initial', 'initials', 'anonymous');--> statement-breakpoint
CREATE TYPE "public"."review_status" AS ENUM('private', 'pending', 'published', 'declined', 'withdrawn');--> statement-breakpoint
CREATE TABLE "session_ratings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"appointment_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"practitioner_id" uuid,
	"kind" "appointment_kind" NOT NULL,
	"session_at" timestamp with time zone NOT NULL,
	"stars" smallint NOT NULL,
	"comment" text,
	"status" "review_status" DEFAULT 'private' NOT NULL,
	"name_style" "review_name_style",
	"public_name" text,
	"consent_at" timestamp with time zone,
	"consent_policy_version" text,
	"needs_attention" boolean DEFAULT false NOT NULL,
	"flags" text[] DEFAULT '{}' NOT NULL,
	"decline_reason" text,
	"moderated_by" uuid,
	"moderated_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"withdrawn_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_ratings_stars_check" CHECK ("session_ratings"."stars" between 1 and 5)
);
--> statement-breakpoint
ALTER TABLE "session_ratings" ADD CONSTRAINT "session_ratings_appointment_id_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_ratings" ADD CONSTRAINT "session_ratings_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_ratings" ADD CONSTRAINT "session_ratings_practitioner_id_users_id_fk" FOREIGN KEY ("practitioner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_ratings" ADD CONSTRAINT "session_ratings_moderated_by_users_id_fk" FOREIGN KEY ("moderated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "session_ratings_appointment_uq" ON "session_ratings" USING btree ("appointment_id");--> statement-breakpoint
CREATE INDEX "session_ratings_client_idx" ON "session_ratings" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "session_ratings_practitioner_idx" ON "session_ratings" USING btree ("practitioner_id","created_at");--> statement-breakpoint
CREATE INDEX "session_ratings_status_idx" ON "session_ratings" USING btree ("status","created_at");