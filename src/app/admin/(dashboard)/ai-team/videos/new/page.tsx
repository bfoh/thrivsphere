import type { Metadata } from "next";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { ScriptForm } from "@/components/admin/ai-team/ScriptForm";
import { Card } from "@/components/admin/ui";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { SCRIPT } from "@/lib/ai-team/media/script";
import { stopState } from "@/lib/ai-team/queries";
import { can } from "@/lib/authz";

export const metadata: Metadata = { title: "Write a video's script", robots: { index: false, follow: false } };

/** What the script form needs to know about a script's limits. One place, used by the new and the change pages. */
const LIMITS = {
  max: { title: SCRIPT.title, idea: SCRIPT.idea, say: SCRIPT.say, showLines: SCRIPT.showLines, showLine: SCRIPT.showLine, note: SCRIPT.note, scenes: SCRIPT.scenes.most },
  least: { scenes: SCRIPT.scenes.least },
  pace: { wordsASecond: SCRIPT.wordsASecond, leadIn: SCRIPT.leadIn, gap: SCRIPT.gap, tail: SCRIPT.tail, least: SCRIPT.seconds.least, most: SCRIPT.seconds.most },
};

export default async function NewScriptPage() {
  const actor = await requireAiTeam("aiteam:assign", { entity: "ai_media_posts", detail: "opened the form for a video's script" });
  const stop = await stopState();
  return (
    <div className="adm-page adm-page--narrow ait-page">
      <AiTeamHead
        title="Write a script"
        description="What the voice says and what is written on screen, scene by scene. The video is made from exactly these words, once you have approved them."
        back={{ href: "/admin/ai-team/videos", label: "Videos" }}
        stop={stop}
        viewerId={actor.userId}
        canStop={can(actor, "aiteam:stop")}
      />
      <Card>
        <ScriptForm {...LIMITS} />
      </Card>
    </div>
  );
}
