import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { ScriptForm } from "@/components/admin/ai-team/ScriptForm";
import { Card } from "@/components/admin/ui";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { SCRIPT } from "@/lib/ai-team/media/script";
import { videoView } from "@/lib/ai-team/media/video-page";
import { stopState } from "@/lib/ai-team/queries";
import { can } from "@/lib/authz";

export const metadata: Metadata = { title: "Change a video's script", robots: { index: false, follow: false } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Change a script that has not been approved yet. An approved script is fixed: the voice and the video are made from it. */
export default async function EditScriptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const actor = await requireAiTeam("aiteam:assign", { entity: "ai_media_posts", entityId: id, detail: "opened a video's script to change it" });
  const [stop, video] = await Promise.all([stopState(), videoView(id, new Date())]);
  if (!video) notFound();
  if (video.post.state !== "script") redirect(`/admin/ai-team/videos/${id}`);
  const { script } = video.post;

  return (
    <div className="adm-page adm-page--narrow ait-page">
      <AiTeamHead title="Change the script" back={{ href: `/admin/ai-team/videos/${id}`, label: "The script" }} stop={stop} viewerId={actor.userId} canStop={can(actor, "aiteam:stop")} />
      <Card>
        <ScriptForm
          script={{ id, title: script.title, idea: script.idea, scenes: script.scenes.map((s) => ({ say: s.say, show: s.show, see: s.see, move: s.move })), look: script.look }}
          max={{ title: SCRIPT.title, idea: SCRIPT.idea, say: SCRIPT.say, showLines: SCRIPT.showLines, showLine: SCRIPT.showLine, note: SCRIPT.note, scenes: SCRIPT.scenes.most }}
          least={{ scenes: SCRIPT.scenes.least }}
          pace={{ wordsASecond: SCRIPT.wordsASecond, leadIn: SCRIPT.leadIn, gap: SCRIPT.gap, tail: SCRIPT.tail, least: SCRIPT.seconds.least, most: SCRIPT.seconds.most }}
        />
      </Card>
    </div>
  );
}
