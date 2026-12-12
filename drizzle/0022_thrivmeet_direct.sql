CREATE TYPE "public"."meeting_engine" AS ENUM('livekit', 'direct');--> statement-breakpoint
CREATE TABLE "meeting_engine_changes" (
	"meeting_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"from_engine" "meeting_engine",
	"to_engine" "meeting_engine" NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meeting_engine_changes_meeting_id_version_pk" PRIMARY KEY("meeting_id","version")
);
--> statement-breakpoint
CREATE TABLE "meeting_failures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"meeting_id" uuid NOT NULL,
	"engine" "meeting_engine" NOT NULL,
	"stage" text NOT NULL,
	"browser" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "meeting_peers" (
	"meeting_id" uuid NOT NULL,
	"place" smallint NOT NULL,
	"participant_id" uuid NOT NULL,
	"connection" uuid NOT NULL,
	"relay_user" text,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meeting_peers_meeting_id_place_pk" PRIMARY KEY("meeting_id","place")
);
--> statement-breakpoint
CREATE TABLE "meeting_signals" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"meeting_id" uuid NOT NULL,
	"to_connection" uuid NOT NULL,
	"from_connection" uuid,
	"kind" text NOT NULL,
	"body_encrypted" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD COLUMN "engine" "meeting_engine" DEFAULT 'livekit' NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD COLUMN "route" text;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD COLUMN "jitter_ms" integer;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD COLUMN "first_audio_ms" integer;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD COLUMN "first_video_ms" integer;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD COLUMN "freezes" integer;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD COLUMN "dropped_frames" integer;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD COLUMN "browser" text;--> statement-breakpoint
ALTER TABLE "meeting_settings" ADD COLUMN "livekit_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_settings" ADD COLUMN "direct_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_settings" ADD COLUMN "engine_mode" text DEFAULT 'livekit' NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_settings" ADD COLUMN "failover" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_settings" ADD COLUMN "relay_only" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_settings" ADD COLUMN "relay_included_gb" integer DEFAULT 1000 NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_settings" ADD COLUMN "default_quality" text DEFAULT 'full' NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_settings" ADD COLUMN "max_people" integer DEFAULT 20 NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_settings" ADD COLUMN "guests_allowed" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_settings" ADD COLUMN "share_default" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_settings" ADD COLUMN "chat_default" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "engine" "meeting_engine";--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "engine_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "changes" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_engine_changes" ADD CONSTRAINT "meeting_engine_changes_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_failures" ADD CONSTRAINT "meeting_failures_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_peers" ADD CONSTRAINT "meeting_peers_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_peers" ADD CONSTRAINT "meeting_peers_participant_id_meeting_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."meeting_participants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_signals" ADD CONSTRAINT "meeting_signals_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "meeting_failures_created_idx" ON "meeting_failures" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_peers_participant_unique" ON "meeting_peers" USING btree ("participant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_peers_connection_unique" ON "meeting_peers" USING btree ("connection");--> statement-breakpoint
CREATE INDEX "meeting_signals_to_idx" ON "meeting_signals" USING btree ("to_connection","id");--> statement-breakpoint
CREATE INDEX "meeting_signals_created_idx" ON "meeting_signals" USING btree ("created_at");