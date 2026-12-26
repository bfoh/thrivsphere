import type { Metadata } from "next";
import Link from "next/link";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { Fold } from "@/components/admin/ai-team/parts";
import { WeeklyCapForm } from "@/components/admin/ai-team/PostForm";
import { Empty } from "@/components/admin/RecordUI";
import { Badge, Notice, TableWrap } from "@/components/admin/ui";
import { getDb } from "@/db";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { POSTING } from "@/lib/ai-team/config";
import { platformsFromEnv } from "@/lib/ai-team/media/platforms";
import { PLATFORM_NAME } from "@/lib/ai-team/media/platforms/types";
import { postsNeedingSomeone } from "@/lib/ai-team/media/posting";
import { videoMaker } from "@/lib/ai-team/media/posts";
import { VIDEOS_SHOWN, videoList } from "@/lib/ai-team/media/video-page";
import { stopState } from "@/lib/ai-team/queries";
import { readSettings } from "@/lib/ai-team/settings";
import { VIDEO_BADGE, dateTime, postBadge } from "@/lib/ai-team/words";
import { can } from "@/lib/authz";
import { firstName } from "@/lib/dashboard";

export const metadata: Metadata = { title: "AI team videos", robots: { index: false, follow: false } };

/**
 * Every video: a script, written by a person or put forward by an AI employee, and, once a person approves it, the video an AI employee made
 * from it. A finished video is a file to watch and download. It is posted only where posting is switched on, and only when
 * the founder or an admin approves that video for that platform on its own page.
 */
export default async function VideosPage() {
  const actor = await requireAiTeam("aiteam:view", { entity: "ai_media_posts", detail: "opened the AI team's videos" });
  const db = getDb();
  const posting = platformsFromEnv().on.length > 0;
  const [stop, all, maker, needed, settings] = await Promise.all([stopState(), videoList(), videoMaker(db), postsNeedingSomeone(db, new Date()), readSettings(db)]);
  const videos = all.slice(0, VIDEOS_SHOWN);
  const mayWrite = can(actor, "aiteam:assign");

  return (
    <div className="adm-page ait-page">
      <AiTeamHead
        title="Videos"
        description={posting ? "Short videos made from a script you approve. A finished video is posted only when the founder or an admin approves it on its own page." : "Short videos made from a script you approve. Nothing is posted anywhere: each video is a file for you to watch and download."}
        stop={stop}
        viewerId={actor.userId}
        canStop={can(actor, "aiteam:stop")}
      />

      {!maker && (
        <div style={{ marginBottom: 16 }}>
          <Notice tone="info">
            <span>No AI employee who makes videos is switched on yet. You can write a script now. To have it made, the founder hires the Motion designer from the Overview page and switches it on.</span>
          </Notice>
        </div>
      )}

      {needed.length > 0 && (
        <div style={{ marginBottom: 16 }}>
          <Notice tone="warn">
            <div>
              <span>These posts need someone to look at them:</span>
              <ul style={{ margin: "8px 0 0", paddingLeft: 20 }}>
                {needed.map((n) => (
                  <li key={`${n.postId}-${n.platform}-${n.state}`}>
                    <Link href={`/admin/ai-team/videos/${n.postId}`}>{n.title}</Link> · {PLATFORM_NAME[n.platform]} · {postBadge(n).label}
                  </li>
                ))}
              </ul>
            </div>
          </Notice>
        </div>
      )}

      {mayWrite && (
        <div className="ait-actions" style={{ marginTop: 0, marginBottom: 20 }}>
          <Link href="/admin/ai-team/videos/new" className="pill pill-teal">
            Write a script
          </Link>
        </div>
      )}

      {videos.length === 0 ? (
        <Empty>No videos yet. A video starts with its script: what the voice says and what is written on screen. Once you approve it, the video is made from exactly those words.</Empty>
      ) : (
        <>
          <TableWrap>
            <table className="adm-table" data-stack>
              <thead>
                <tr>
                  {["Video", "Where it is", "Script by", "Last changed"].map((h) => (
                    <th key={h} scope="col">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {videos.map((v) => {
                  const badge = VIDEO_BADGE[v.state] ?? { label: v.state, tone: "neutral" as const };
                  return (
                    <tr key={v.id}>
                      <td data-label="Video">
                        <Link href={`/admin/ai-team/videos/${v.id}`}>{v.title}</Link>
                      </td>
                      <td data-label="Where it is">
                        <Badge tone={badge.tone}>{badge.label}</Badge>
                      </td>
                      <td data-label="Script by">{v.proposedBy ? `${v.proposedBy}, an AI employee` : v.createdBy === actor.userId ? "You" : (firstName(v.writtenBy) ?? "Someone who has left")}</td>
                      <td data-label="Last changed">{dateTime(v.updatedAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
          {all.length > VIDEOS_SHOWN && <p className="ait-facts">The {VIDEOS_SHOWN} most recently changed are shown.</p>}
        </>
      )}

      {posting && can(actor, "aiteam:manage") && (
        <Fold summary={`Limit on posts: ${settings.weeklyPostsCap} on each platform in any seven days`} style={{ marginTop: 20 }}>
          <WeeklyCapForm cap={settings.weeklyPostsCap} most={POSTING.weeklyMost} />
        </Fold>
      )}
    </div>
  );
}
