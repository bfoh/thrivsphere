-- Mail in the back office, kept in Lark (docs/lark-mail.md).
--
-- Connections (tokens encrypted), shared mailboxes and who may use them,
-- unread totals, signatures, what a draft replies to, a record of sends that
-- stops repeats, attachments waiting to go, who handled a shared enquiry, and
-- the month's count of calls to Lark. No email text, subjects or recipients.
--
-- Only adds new tables. No existing rows change.
CREATE TYPE "public"."mail_activity_action" AS ENUM('claimed', 'released', 'sent', 'replied', 'forwarded', 'archived', 'moved', 'trashed', 'spam');--> statement-breakpoint
CREATE TYPE "public"."mail_connection_status" AS ENUM('active', 'needs_reconnect');--> statement-breakpoint
CREATE TYPE "public"."mail_kind" AS ENUM('new', 'reply', 'reply_all', 'forward');--> statement-breakpoint
CREATE TYPE "public"."mail_send_status" AS ENUM('sending', 'sent', 'failed', 'unknown');--> statement-breakpoint
CREATE TABLE "mail_activity" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"user_id" uuid,
	"action" "mail_activity_action" NOT NULL,
	"thread_id" text,
	"message_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_api_usage" (
	"month" text PRIMARY KEY NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_connections" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"address" text NOT NULL,
	"display_name" text,
	"access_token" text NOT NULL,
	"refresh_token" text NOT NULL,
	"access_expires_at" timestamp with time zone NOT NULL,
	"refresh_expires_at" timestamp with time zone NOT NULL,
	"scopes" text DEFAULT '' NOT NULL,
	"status" "mail_connection_status" DEFAULT 'active' NOT NULL,
	"status_reason" text,
	"token_version" integer DEFAULT 1 NOT NULL,
	"lease_id" uuid,
	"lease_until" timestamp with time zone,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"refreshed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_drafts" (
	"address" text NOT NULL,
	"draft_id" text NOT NULL,
	"kind" "mail_kind" DEFAULT 'new' NOT NULL,
	"source_message_id" text,
	"include_original" boolean DEFAULT true NOT NULL,
	"user_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_drafts_address_draft_id_pk" PRIMARY KEY("address","draft_id")
);
--> statement-breakpoint
CREATE TABLE "mail_mailbox_access" (
	"mailbox_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"granted_by" uuid,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_mailbox_access_mailbox_id_user_id_pk" PRIMARY KEY("mailbox_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "mail_mailbox_state" (
	"address" text PRIMARY KEY NOT NULL,
	"unread" integer DEFAULT 0 NOT NULL,
	"synced_at" timestamp with time zone,
	"last_event_at" timestamp with time zone,
	"subscribed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "mail_sends" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"shared_mailbox_id" uuid,
	"kind" "mail_kind" NOT NULL,
	"status" "mail_send_status" DEFAULT 'sending' NOT NULL,
	"recipients" integer NOT NULL,
	"message_id" text,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_shared_mailboxes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"address" text NOT NULL,
	"name" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_signatures" (
	"user_id" uuid NOT NULL,
	"mailbox" text NOT NULL,
	"html" text DEFAULT '' NOT NULL,
	"on_replies" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_signatures_user_id_mailbox_pk" PRIMARY KEY("user_id","mailbox")
);
--> statement-breakpoint
CREATE TABLE "mail_uploads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"filename" text NOT NULL,
	"content_type" text NOT NULL,
	"bytes" integer NOT NULL,
	"parts" integer NOT NULL,
	"complete" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mail_activity" ADD CONSTRAINT "mail_activity_mailbox_id_mail_shared_mailboxes_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mail_shared_mailboxes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_activity" ADD CONSTRAINT "mail_activity_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_connections" ADD CONSTRAINT "mail_connections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_drafts" ADD CONSTRAINT "mail_drafts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_mailbox_access" ADD CONSTRAINT "mail_mailbox_access_mailbox_id_mail_shared_mailboxes_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mail_shared_mailboxes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_mailbox_access" ADD CONSTRAINT "mail_mailbox_access_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_mailbox_access" ADD CONSTRAINT "mail_mailbox_access_granted_by_users_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_sends" ADD CONSTRAINT "mail_sends_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_sends" ADD CONSTRAINT "mail_sends_shared_mailbox_id_mail_shared_mailboxes_id_fk" FOREIGN KEY ("shared_mailbox_id") REFERENCES "public"."mail_shared_mailboxes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_shared_mailboxes" ADD CONSTRAINT "mail_shared_mailboxes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_signatures" ADD CONSTRAINT "mail_signatures_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_uploads" ADD CONSTRAINT "mail_uploads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mail_activity_thread_idx" ON "mail_activity" USING btree ("mailbox_id","thread_id","created_at");--> statement-breakpoint
CREATE INDEX "mail_activity_created_idx" ON "mail_activity" USING btree ("mailbox_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "mail_connections_address_idx" ON "mail_connections" USING btree ("address");--> statement-breakpoint
CREATE INDEX "mail_mailbox_access_user_idx" ON "mail_mailbox_access" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "mail_sends_user_idx" ON "mail_sends" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "mail_shared_mailboxes_address_idx" ON "mail_shared_mailboxes" USING btree ("address");--> statement-breakpoint
CREATE INDEX "mail_uploads_user_idx" ON "mail_uploads" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "mail_uploads_created_idx" ON "mail_uploads" USING btree ("created_at");