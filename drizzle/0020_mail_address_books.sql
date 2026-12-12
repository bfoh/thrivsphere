-- Who each mailbox has written to, so mail can suggest addresses as someone
-- types (docs/lark-mail.md). One encrypted list per mailbox: addresses and
-- names only, deleted when the mailbox is disconnected or removed.
--
-- Only adds a new table. No existing rows change.
CREATE TABLE "mail_address_books" (
	"address" text PRIMARY KEY NOT NULL,
	"contacts" text NOT NULL,
	"loaded_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL
);
