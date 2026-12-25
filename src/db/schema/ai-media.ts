import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { MediaCaptions } from "../../lib/ai-team/media/captions";
import type { Timings } from "../../lib/ai-team/media/narration";
import type { MediaScript } from "../../lib/ai-team/media/script";
import { aiTasks } from "./ai-team";
import { users } from "./identity";

/**
 * Short videos made by the AI team (design: docs/ai-workforce/design-media-team.md).
 *
 * What shapes these tables:
 *  - A video starts as a script, and nothing is made until a person has approved that script.
 *    The approval is of the exact words: `script_hash` is what was approved.
 *  - The voice is made by this application from the approved script, never by an AI employee,
 *    and is kept: the same take is used for everything that follows.
 *  - A finished file is checked by this application's own code and kept in private storage. What
 *    a person downloads is the file after our own sound mix, so its voice is the approved take.
 *  - A video goes out only through `ai_media_outputs`: one row for one post on one platform,
 *    written when the founder approves that exact file and those exact words. No table holds a
 *    platform's sign-in: those are server secrets, read only by the code that posts.
 *  - No table here holds anything about a client. A script is public marketing words.
 */

/** The voice-over for one video: where the take is kept, and when each scene and phrase is spoken. */
export type AiNarration = {
  /** Where the voice came from, such as `google`. */
  source: string;
  voice: string;
  /** The take, in private storage: 48 kHz stereo WAV. */
  blobPath: string;
  sha256: string;
  bytes: number;
  /** How many characters were sent to be spoken, which is what the provider charges by. */
  characters: number;
  timings: Timings;
};

/** A file kept at the provider so that a session can be given it, by name. */
export type AiRemoteFile = { name: string; fileId: string };

/** What our own code found when it read a finished file. Fixed words, written by code. */
export type AiMediaChecks = {
  /** Problems with the file's format. A file with any is refused, so a stored file has none. */
  format: string[];
  /** Whether the music and effects were handed in as a file of their own. */
  score: boolean;
  /** Why our own sound mix has not been done, when it could not be. */
  mixProblem?: string;
  /** What the check of the words on screen found, once a person has asked for it (media/screen-words.ts). */
  words?: { at: string; stills: number; /** On screen and not in the script, with the second it was first seen. */ extra: { text: string; second: number }[]; /** In the script and seen in no still. */ missing: string[] };
};

/**
 * One video. `state`:
 *  - `script`: written, waiting for a person to approve it.
 *  - `voice`: approved. The voice is being made, or making it failed and can be tried again.
 *  - `making`: an AI employee has been given the task of making it.
 *  - `ready`: a finished file passed its checks and can be downloaded.
 *  - `not_made`: the task ended without a file that passed.
 *  - `refused`: a person refused the script. `cancelled`: a person withdrew it.
 */
export const aiMediaPosts = pgTable(
  "ai_media_posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    /** What the person asked for, in their own words. Public marketing words only. */
    brief: text("brief"),
    script: jsonb("script").$type<MediaScript>().notNull(),
    /** Of the script as it stands. Approval records this, and the voice and the video are made from the script that has it. */
    scriptHash: text("script_hash").notNull(),
    /** The words to post with the video, for each platform. No part of what is approved: the video is made without them. */
    captions: jsonb("captions").$type<MediaCaptions>(),
    state: text("state").notNull().default("script"),
    /** Why it was refused or could not be made. A fixed code, or a person's own words for a refusal. */
    note: text("note"),
    /** The task in which an AI employee proposed this script. Null when a person wrote it. */
    proposedByTask: uuid("proposed_by_task").references(() => aiTasks.id, { onDelete: "set null" }),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    /** The script's hash when it was approved. */
    approvedHash: text("approved_hash"),
    narration: jsonb("narration").$type<AiNarration>(),
    /** The task of making the video, given in the name of the person who approved the script. */
    videoTaskId: uuid("video_task_id").references(() => aiTasks.id, { onDelete: "set null" }),
    /** The voice and its timings as kept at the provider for that task's session. Deleted there when the task ends. */
    sessionFiles: jsonb("session_files").$type<AiRemoteFile[]>(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ai_media_posts_state_idx").on(t.state, t.updatedAt), uniqueIndex("ai_media_posts_task_uq").on(t.videoTaskId)]
);

/**
 * One finished file of one video, in one shape. A task hands in one file for a shape: handing in
 * again replaces it. `blob_path` is the file as the AI employee made it; `final_path` is the same
 * picture with our own sound mix, which is the one a person is given.
 */
export const aiMediaFiles = pgTable(
  "ai_media_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    postId: uuid("post_id")
      .notNull()
      .references(() => aiMediaPosts.id, { onDelete: "cascade" }),
    taskId: uuid("task_id")
      .notNull()
      .references(() => aiTasks.id, { onDelete: "cascade" }),
    /** `9x16`, `1x1` or `16x9`. */
    shape: text("shape").notNull(),
    blobPath: text("blob_path").notNull(),
    sha256: text("sha256").notNull(),
    bytes: integer("bytes").notNull(),
    /** Its length, in thousandths of a second. */
    millis: integer("millis").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    /** The music and effects alone, as handed in, for our own sound mix. */
    scorePath: text("score_path"),
    finalPath: text("final_path"),
    finalSha256: text("final_sha256"),
    finalBytes: integer("final_bytes"),
    mixedAt: timestamp("mixed_at", { withTimezone: true }),
    checks: jsonb("checks").$type<AiMediaChecks>().notNull(),
    /** When the stored files are deleted by the scheduled job. */
    deleteAfter: timestamp("delete_after", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("ai_media_files_task_shape_uq").on(t.taskId, t.shape), index("ai_media_files_post_idx").on(t.postId, t.createdAt), index("ai_media_files_delete_idx").on(t.deleteAfter)]
);

/**
 * What a video-making AI employee is given that is kept at the provider: the studio kit (one
 * archive of templates, fonts and the recorder) and its written guides. One row for each, by
 * name. Put there by the developer; nothing an AI employee does changes a row.
 */
export const aiMediaAssets = pgTable(
  "ai_media_assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** `kit` or `guide`. */
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    /** Of the content that was uploaded, so a change is noticed. */
    hash: text("hash").notNull(),
    /** The provider's id for it: a file's id for the kit, a skill's id for a guide. */
    remoteId: text("remote_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("ai_media_assets_name_uq").on(t.kind, t.name)]
);

/**
 * One post of one video on one platform. The row is written by a person's approval and holds a
 * copy of everything they approved; none of it is changed afterwards. `state`:
 *  - `approved`: goes out at `send_at`. For TikTok, waiting for a person to post it by hand.
 *  - `sending`: the platform is being asked now. Never sent a second time from here.
 *  - `sent`: the platform said it is posted. `handed_over`: a person posted it on TikTok.
 *  - `unsure`: it may or may not be out, so a person looks and says.
 *  - `failed`: it is not out. `cancelled`: withdrawn before it went, by a person or by Stop all.
 */
export const aiMediaOutputs = pgTable(
  "ai_media_outputs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    postId: uuid("post_id")
      .notNull()
      .references(() => aiMediaPosts.id, { onDelete: "cascade" }),
    /** `instagram`, `facebook`, `youtube` or `tiktok`. */
    platform: text("platform").notNull(),
    /** The account it was approved for, by the platform's own id. Null for TikTok, which a person posts to. */
    account: text("account"),
    /** The stored file. Null once that file has been deleted; `file_sha256` stays. */
    fileId: uuid("file_id").references(() => aiMediaFiles.id, { onDelete: "set null" }),
    fileSha256: text("file_sha256").notNull(),
    caption: text("caption").notNull(),
    /** YouTube only. */
    title: text("title"),
    /** YouTube only: `private`, `unlisted` or `public`. */
    visibility: text("visibility"),
    /** Whether the platform is told that the voice was made by AI. */
    aiLabel: boolean("ai_label").notNull(),
    /** Of all of the above together, when it was approved. Worked out again before it is sent. */
    approvedHash: text("approved_hash").notNull(),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }).notNull(),
    sendAt: timestamp("send_at", { withTimezone: true }).notNull(),
    state: text("state").notNull().default("approved"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    remoteId: text("remote_id"),
    remoteUrl: text("remote_url"),
    /** Why it is not out, or may not be, in words for staff. Can quote the platform. */
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("ai_media_outputs_post_idx").on(t.postId, t.createdAt),
    index("ai_media_outputs_due_idx").on(t.state, t.sendAt),
    // The same file is never on its way to, or out on, one platform twice.
    uniqueIndex("ai_media_outputs_once_uq").on(t.postId, t.platform, t.fileSha256).where(sql`${t.state} in ('approved', 'sending', 'unsure', 'sent', 'handed_over')`),
  ]
);
