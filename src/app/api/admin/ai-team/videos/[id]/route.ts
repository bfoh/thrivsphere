import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { aiMediaFiles, aiMediaOutputs, aiMediaPosts } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { can } from "@/lib/authz";
import { aiTeamEnabled, aiTeamOpenTo } from "@/lib/ai-team/config";
import { shownFile } from "@/lib/ai-team/media/posts";
import { byteRange, fileName, serveBytes } from "@/lib/ai-team/media/serve";
import { blobStore } from "@/lib/ai-team/media/store";
import { getCurrentActor } from "@/lib/session";

/**
 * A finished video, for a signed-in person who may see the AI team. The file is in private
 * storage, so this is the only way to it. `?download=1` saves it under the video's title.
 * `?made=1` sends the file as the AI employee handed it in, where our own sound mix has replaced it.
 * `?post=…` sends exactly the file approved for one post, or nothing: a person is about to put it out in public.
 *
 * A player asks for a video in many pieces. Who is asking is checked for every piece; the record
 * that someone watched or downloaded it is written once, for the piece that starts the file.
 */
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => new Response("Not found", { status: 404 });

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // While the AI team is off, or not open to this person, there is nothing here at all.
  if (!aiTeamEnabled() || !UUID.test(id)) return notFound();
  const actor = await getCurrentActor();
  if (!actor) {
    await recordAudit({ actorId: null, action: "permission_denied", entity: "ai_media_files", entityId: id, detail: "unauthenticated attempt: aiteam:view" });
    return new Response("Unauthorized", { status: 401 });
  }
  if (!aiTeamOpenTo(actor.userId)) return notFound();
  if (!can(actor, "aiteam:view")) {
    await recordAudit({ actorId: actor.userId, action: "permission_denied", entity: "ai_media_files", entityId: id, detail: `lacks aiteam:view (role: ${actor.role})` });
    return notFound();
  }

  const url = new URL(request.url);
  const download = url.searchParams.get("download") === "1";
  const db = getDb();
  const [post] = await db.select({ id: aiMediaPosts.id, title: aiMediaPosts.title, state: aiMediaPosts.state, videoTaskId: aiMediaPosts.videoTaskId }).from(aiMediaPosts).where(eq(aiMediaPosts.id, id)).limit(1);
  const forPost = url.searchParams.get("post");
  if (forPost !== null && !UUID.test(forPost)) return notFound();
  const [approved] = forPost ? await db.select({ file: aiMediaFiles, sha256: aiMediaOutputs.fileSha256 }).from(aiMediaOutputs).innerJoin(aiMediaFiles, eq(aiMediaFiles.id, aiMediaOutputs.fileId)).where(and(eq(aiMediaOutputs.id, forPost), eq(aiMediaOutputs.postId, id))).limit(1) : [];
  // Otherwise the same file the video's page shows.
  const file = !post ? null : forPost ? approved?.file : await shownFile(db, post);
  if (!post || !file) return notFound();
  const path = !forPost && url.searchParams.get("made") === "1" ? file.blobPath : (file.finalPath ?? file.blobPath);

  let bytes: Buffer | null;
  try {
    bytes = await blobStore().get(path);
    // Our own sound mix is on record and not in storage: the video as it was handed in is still the video.
    if (!bytes && path !== file.blobPath) {
      console.error("[ai-team] a video's final mix is on record and not in storage", { id, fileId: file.id });
      bytes = await blobStore().get(file.blobPath);
    }
  } catch (err) {
    console.error("[ai-team] a video could not be read from storage", { id, err });
    return new Response("That video is not available just now.", { status: 503 });
  }
  if (!bytes) return notFound();
  if (approved && createHash("sha256").update(bytes).digest("hex") !== approved.sha256) {
    console.error("[ai-team] a stored video is not the one that was approved for posting", { id, fileId: file.id });
    return new Response("The stored video is not the one that was approved. Tell the developer.", { status: 409 });
  }

  const range = request.headers.get("range");
  const asked = byteRange(range, bytes.length);
  if (asked === null || (asked !== "bad" && asked.first === 0)) {
    await recordAudit({ actorId: actor.userId, action: download ? "export" : "view", entity: "ai_media_files", entityId: file.id, detail: download ? "downloaded an AI team video" : "watched an AI team video" });
  }
  return serveBytes(bytes, { range, contentType: "video/mp4", downloadAs: download ? fileName(post.title, "mp4") : undefined });
}
