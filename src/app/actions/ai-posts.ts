"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import type { AiTeamFormState } from "@/lib/ai-team/form-state";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { approvePosting, cancelPosting, markHandedOver, sendDue, setWeeklyCap, settleUnsure, tryPostingAgain } from "@/lib/ai-team/media/posting";
import { POST_PLATFORMS } from "@/lib/ai-team/media/platforms/types";
import type { PostResult } from "@/lib/ai-team/media/write";
import { postingDeps } from "@/lib/ai-team/server";
import { londonDateTime } from "@/lib/safeguarding-rules";

/**
 * What the founder or an admin does to put a finished video in public: approve it for each platform, call it
 * back, try again, and say what happened where only a person can know. Anyone who may stop the AI
 * team may also call a post back. Each is audited under the person's own name.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const failed = (message: string): AiTeamFormState => ({ status: "error", message });
const refused = (out: Extract<PostResult, { ok: false }>): AiTeamFormState => failed([out.message, ...(out.problems ?? [])].join("\n"));
const GONE = "That post could not be found.";

function text(fd: FormData, name: string) {
  const v = fd.get(name);
  return typeof v === "string" ? v : "";
}
function idOf(fd: FormData): string | undefined {
  const id = text(fd, "id");
  return UUID.test(id) ? id : undefined;
}
const page = (postId: string) => `/admin/ai-team/videos/${postId}`;

/** Back to the video's page, read afresh. */
function show(postId: string): never {
  revalidatePath("/admin/ai-team/videos", "layout");
  redirect(page(postId));
}
/** Send what is due once the page has gone. The scheduled job picks up whatever this does not reach. */
const sendSoon = () => after(() => sendDue(postingDeps()).catch((err) => console.error("[ai-team] could not send approved posts", { err })));

/** Approve the finished video, as just watched, for the platforms ticked and with the words as they stand in the form. */
export async function approvePostingAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const platforms = POST_PLATFORMS.filter((p) => fd.get(`on-${p}`) === "yes");
  const actor = await requireAiTeam("aiteam:publish", { entity: "ai_media_posts", entityId: id, action: "update", detail: `pressed approve and post for a video (${platforms.join(", ") || "no platform chosen"})` });
  if (!id) return failed("That video could not be found.");
  let sendAt: Date | null = null;
  if (text(fd, "when") === "later") {
    sendAt = londonDateTime(text(fd, "date"), text(fd, "time"));
    if (!sendAt) return failed("Give the day and the time it should go out.");
  }
  const out = await approvePosting(postingDeps(), actor, {
    postId: id,
    fileSha: text(fd, "file"),
    platforms: platforms.map((platform) => ({ platform, caption: text(fd, `words-${platform}`), title: platform === "youtube" ? text(fd, "title") : undefined })),
    visibility: text(fd, "visibility"),
    sendAt,
  });
  if (!out.ok) return refused(out);
  if (!sendAt) sendSoon();
  show(id);
}

export async function cancelPostingAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const actor = await requireAiTeam("aiteam:stop", { entity: "ai_media_outputs", entityId: id, action: "update", detail: "called back an approved post" });
  if (!id) return failed(GONE);
  const out = await cancelPosting(postingDeps(), actor, id);
  if (!out.ok) return refused(out);
  show(out.id);
}

export async function tryPostingAgainAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const actor = await requireAiTeam("aiteam:publish", { entity: "ai_media_outputs", entityId: id, action: "update", detail: "approved a failed post again" });
  if (!id) return failed(GONE);
  const out = await tryPostingAgain(postingDeps(), actor, id);
  if (!out.ok) return refused(out);
  sendSoon();
  show(out.id);
}

/** The person looked at the platform: the post is there, or it is not. */
export async function settleUnsureAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const there = text(fd, "there");
  const actor = await requireAiTeam("aiteam:publish", { entity: "ai_media_outputs", entityId: id, action: "update", detail: "said whether a post went out" });
  if (!id) return failed(GONE);
  if (there !== "yes" && there !== "no") return failed("Say whether the video is there.");
  const out = await settleUnsure(postingDeps(), actor, id, there === "yes", text(fd, "link"));
  if (!out.ok) return refused(out);
  show(out.id);
}

export async function handedOverAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const actor = await requireAiTeam("aiteam:publish", { entity: "ai_media_outputs", entityId: id, action: "update", detail: "said a video was posted on TikTok by hand" });
  if (!id) return failed(GONE);
  const out = await markHandedOver(postingDeps(), actor, id, text(fd, "link"));
  if (!out.ok) return refused(out);
  show(out.id);
}

export async function setWeeklyCapAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const actor = await requireAiTeam("aiteam:manage", { entity: "ai_settings", action: "update", detail: "changed the weekly limit on posts" });
  const out = await setWeeklyCap(postingDeps(), actor, text(fd, "cap"));
  if (!out.ok) return failed(out.message);
  revalidatePath("/admin/ai-team/videos");
  redirect("/admin/ai-team/videos");
}
