import Link from "next/link";
import { cancelPostingAction, tryPostingAgainAction } from "@/app/actions/ai-posts";
import { Badge, Card, Notice } from "@/components/admin/ui";
import type { Output } from "@/lib/ai-team/media/posting";
import { PLATFORM_NAME, type PostPlatform } from "@/lib/ai-team/media/platforms/types";
import { dateTime, postBadge, weekdayTime } from "@/lib/ai-team/words";
import { ActionButton } from "./ActionButton";
import { Fold } from "./parts";
import { UnsureForm } from "./PostForm";

const SEEN_BY: Record<string, string> = { private: "private, only you can see it", unlisted: "unlisted, anyone with the link can see it", public: "public" };

/** What has become of one post, in a sentence. */
function line(o: Output, who: (id: string | null) => string) {
  const by = `approved by ${who(o.approvedBy)}`;
  if (o.state === "approved") return o.platform === "tiktok" ? `For you to post by hand from ${weekdayTime(o.sendAt)} · ${by}` : `Goes out ${weekdayTime(o.sendAt)}, or within a few minutes after · ${by}`;
  if (o.state === "sending") return `Started ${dateTime(o.startedAt ?? o.updatedAt)}. It can take a few minutes · ${by}`;
  if (o.state === "sent" || o.state === "handed_over") return `${dateTime(o.sentAt ?? o.updatedAt)} · ${by}`;
  return `${dateTime(o.updatedAt)} · ${by}`;
}

/** Where a video has been posted, or is on its way to, and what a person can do about each. */
export function Posts({ outputs, videoId, who, mayPublish, mayCancel }: { outputs: Output[]; videoId: string; who: (id: string | null) => string; mayPublish: boolean; mayCancel: boolean }) {
  return (
    <Card title="Where it has gone" style={{ marginTop: 18 }}>
      <div style={{ display: "grid", gap: 18 }}>
        {outputs.map((o, i) => {
          const platform = o.platform as PostPlatform;
          const badge = postBadge(o);
          return (
            <section key={o.id} aria-label={PLATFORM_NAME[platform]} style={i ? { borderTop: "1px solid var(--a-line)", paddingTop: 16 } : undefined}>
              <p style={{ margin: 0, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                <strong>{PLATFORM_NAME[platform]}</strong>
                <Badge tone={badge.tone}>{badge.label}</Badge>
              </p>
              <p className="ait-facts" style={{ margin: "6px 0 0" }}>
                {line(o, who)}
                {o.visibility && ` · ${SEEN_BY[o.visibility] ?? o.visibility}`}
              </p>
              {o.error && <p style={{ margin: "8px 0 0", overflowWrap: "anywhere" }}>{o.error}</p>}
              {o.remoteUrl && (
                <p style={{ margin: "8px 0 0" }}>
                  <a href={o.remoteUrl} target="_blank" rel="noopener noreferrer">
                    See the post on {PLATFORM_NAME[platform]}
                  </a>
                </p>
              )}
              <Fold summary="The words approved for it" style={{ marginTop: 10 }}>
                <div style={{ padding: "0 14px 14px" }}>
                  {o.title && <p style={{ margin: "0 0 10px", fontWeight: 600 }}>{o.title}</p>}
                  <p style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{o.caption}</p>
                </div>
              </Fold>
              {o.state === "unsure" &&
                (mayPublish ? (
                  <UnsureForm id={o.id} platform={platform} />
                ) : (
                  <Notice tone="warn">
                    <span>The founder or an admin needs to look at {PLATFORM_NAME[platform]} and say whether it is there. It is not sent again until then.</span>
                  </Notice>
                ))}
              {(o.state === "approved" || o.state === "failed") && (
                <div className="ait-actions">
                  {o.state === "approved" && o.platform === "tiktok" && mayPublish && (
                    <Link href={`/admin/ai-team/videos/${videoId}/tiktok`} className="pill pill-teal">
                      Post it on TikTok
                    </Link>
                  )}
                  {o.state === "failed" && mayPublish && (
                    <ActionButton action={tryPostingAgainAction} fields={{ id: o.id }} busy="Checking…">
                      Try again now
                    </ActionButton>
                  )}
                  {o.state === "approved" && mayCancel && (
                    <ActionButton action={cancelPostingAction} fields={{ id: o.id }} busy="Cancelling…" className="pill pill-ghost">
                      Cancel this post
                    </ActionButton>
                  )}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </Card>
  );
}
