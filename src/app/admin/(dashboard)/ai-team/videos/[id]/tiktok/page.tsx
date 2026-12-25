import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { CopyButton } from "@/components/admin/ai-team/Captions";
import { HandedOverForm } from "@/components/admin/ai-team/PostForm";
import { Card, Notice } from "@/components/admin/ui";
import { requireFounderPage } from "@/lib/ai-team/guard";
import { videoView } from "@/lib/ai-team/media/video-page";
import { stopState } from "@/lib/ai-team/queries";
import { can } from "@/lib/authz";

export const metadata: Metadata = { title: "Post a video on TikTok", robots: { index: false, follow: false } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Putting an approved video on TikTok by hand, from a phone: save it, copy the words, post it, say so. */
export default async function TikTokPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const actor = await requireFounderPage("aiteam:publish", { entity: "ai_media_posts", entityId: id, detail: "opened the page for posting a video on TikTok" });
  const [stop, video] = await Promise.all([stopState(), videoView(id, new Date())]);
  if (!video) notFound();
  const output = video.outputs.find((o) => o.platform === "tiktok" && o.state === "approved");
  // Already marked as posted, or cancelled: the video's page says which.
  if (!output) redirect(`/admin/ai-team/videos/${id}`);
  const sameFile = video.file?.finalSha256 === output.fileSha256;

  return (
    <div className="adm-page adm-page--narrow ait-page">
      <AiTeamHead title="Post it on TikTok" description={video.post.title} back={{ href: `/admin/ai-team/videos/${id}`, label: "The video" }} stop={stop} viewerId={actor.userId} canStop={can(actor, "aiteam:stop")} />
      {!sameFile ? (
        <Notice tone="warn">
          <span>The video has been made again since this was approved. Go back to the video, cancel this post, and approve the new one.</span>
        </Notice>
      ) : (
        <>
          <Card title="1. Save the video" subtitle="Do this on the phone that has TikTok.">
            <div className="ait-actions" style={{ marginTop: 0 }}>
              <a href={`/api/admin/ai-team/videos/${id}?download=1&post=${output.id}`} className="pill pill-teal">
                Save the video
              </a>
            </div>
          </Card>
          <Card title="2. Copy the words" style={{ marginTop: 18 }}>
            <p style={{ margin: "0 0 12px", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{output.caption}</p>
            <CopyButton text={output.caption} label="TikTok caption" />
          </Card>
          <Card title="3. Post it in TikTok" style={{ marginTop: 18 }}>
            <p style={{ marginTop: 0 }}>Choose the saved video, paste the words, and switch on the label that says it was made with AI: the voice is an AI voice.</p>
            <div className="ait-actions">
              <a href="https://www.tiktok.com/upload" target="_blank" rel="noopener noreferrer" className="pill pill-ghost">
                Open TikTok
              </a>
            </div>
          </Card>
          <Card title="4. Say it is done" style={{ marginTop: 18 }}>
            <HandedOverForm id={output.id} />
          </Card>
        </>
      )}
    </div>
  );
}
