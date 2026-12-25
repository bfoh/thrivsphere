import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { approveScriptAction, checkWordsAction, continueVideoAction, makeAgainAction, mixVideoAction } from "@/app/actions/ai-videos";
import { ActionButton } from "@/components/admin/ai-team/ActionButton";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { AutoRefresh } from "@/components/admin/ai-team/AutoRefresh";
import { Captions, CaptionsForm } from "@/components/admin/ai-team/Captions";
import { Fold } from "@/components/admin/ai-team/parts";
import { PostForm } from "@/components/admin/ai-team/PostForm";
import { Posts } from "@/components/admin/ai-team/Posts";
import { ScreenWords } from "@/components/admin/ai-team/ScreenWords";
import { ApproveScriptForm, RefuseScriptForm } from "@/components/admin/ai-team/ScriptForm";
import { Badge, Card, Notice } from "@/components/admin/ui";
import { getDb } from "@/db";
import { POSTING, VIDEO } from "@/lib/ai-team/config";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { platformsFromEnv } from "@/lib/ai-team/media/platforms";
import { ENDED_EARLY, NOT_MADE, mayStartVideo, videoTaskCents, voiceProblem } from "@/lib/ai-team/media/posts";
import { likelyCents } from "@/lib/ai-team/media/screen-words";
import { estimatedSeconds, scriptText, wordsSpoken } from "@/lib/ai-team/media/script";
import { videoView } from "@/lib/ai-team/media/video-page";
import { stopState } from "@/lib/ai-team/queries";
import { mediaDeps } from "@/lib/ai-team/server";
import { MIX_PROBLEM, VIDEO_BADGE, dateTime, dollars } from "@/lib/ai-team/words";
import { can } from "@/lib/authz";
import { firstName } from "@/lib/dashboard";

export const metadata: Metadata = { title: "AI team video", robots: { index: false, follow: false } };
/**
 * What is pressed on this page runs here. Approving a script makes the voice and then starts the video's
 * task once the page has been sent, whose first stretch of work can take a few minutes; the sound
 * mix can take up to two. Posting a video now is also done once the page has been sent.
 */
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const labelled = { margin: 0, display: "grid", gap: 14 } as const;
const megabytes = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;

/**
 * One video: its script, and what has happened to it. A person reads the script here and
 * approves or refuses it; once the video is made, this is where it is watched and downloaded.
 *
 * The page says plainly what this system checked about a finished video and what it did not,
 * so that nobody takes a check for granted that was never made.
 */
export default async function VideoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const actor = await requireAiTeam("aiteam:view", { entity: "ai_media_posts", entityId: id, detail: "opened an AI team video" });
  const now = new Date();
  const [stop, video] = await Promise.all([stopState(), videoView(id, now)]);
  if (!video) notFound();
  const { post, file, task, waitingOn, proposal } = video;
  // What is shown came from the task that is waiting for an answer, not from an earlier attempt.
  const soFar = post.state === "making" && !!file && !!task && file.taskId === task.id;
  const { script } = post;
  const posting = platformsFromEnv();
  const mayPublish = can(actor, "aiteam:publish");
  // One day, as a date box wants it, by the UK's calendar.
  const dayAhead = (days: number) => new Date(now.getTime() + days * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Europe/London" });
  const underWay = video.outputs.some((o) => o.state === "sending" || (o.state === "approved" && o.platform !== "tiktok" && o.sendAt <= now));
  const mayAct = can(actor, "aiteam:assign");
  const badge = VIDEO_BADGE[post.state] ?? { label: post.state, tone: "neutral" as const };
  const who = (userId: string | null) => (userId === actor.userId ? "you" : (firstName(userId ? video.names.get(userId) : null) ?? "someone who has left"));
  // What starting a video needs, asked only where the page offers to start one.
  const ready = mayAct && ["script", "voice", "not_made", "ready"].includes(post.state) ? await mayStartVideo({ db: getDb(), voice: mediaDeps().voice, now: () => new Date() }) : null;
  const limit = ready?.ok ? dollars(videoTaskCents(ready.maker) / 100) : null;
  // A voice that came out too long can never be made into a video, so the page does not offer to try.
  const voiceFits = !post.narration || !voiceProblem(post.narration);
  const voiceCost = Math.max(1, Math.ceil((scriptText(script).length * VIDEO.voiceMicroUsdPerCharacter) / 10_000));
  const read = file?.checks.words;
  const words = !read ? "unchecked" : read.extra.length || read.missing.length ? "differ" : "right";
  const address = `/api/admin/ai-team/videos/${post.id}`;
  // The address changes with the file, so a browser never shows an earlier attempt.
  const version = file ? (file.finalSha256 ?? file.sha256).slice(0, 12) : "";

  return (
    <div className="adm-page adm-page--narrow ait-page">
      {(post.state === "making" || underWay) && <AutoRefresh seconds={20} />}
      <AiTeamHead title={post.title} back={{ href: "/admin/ai-team/videos", label: "Videos" }} stop={stop} viewerId={actor.userId} canStop={can(actor, "aiteam:stop")} />

      <p className="ait-facts" style={{ marginTop: -8, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <Badge tone={badge.tone}>{badge.label}</Badge>
        <span>
          {proposal ? (
            <>
              Script by {proposal.employee}, an AI employee, in <Link href={`/admin/ai-team/tasks/${proposal.taskId}`}>a task</Link> given by {who(post.createdBy)}
            </>
          ) : (
            <>Script started by {who(post.createdBy)}</>
          )}{" "}
          · {dateTime(post.createdAt)}
          {post.approvedAt && (
            <>
              {" "}
              · approved by {who(post.approvedBy)} · {dateTime(post.approvedAt)}
            </>
          )}
        </span>
      </p>

      {post.state === "script" && (
        <div style={{ marginTop: 14 }}>
          <Notice tone="info">
            <span>Read the script below. The video is made from exactly these words: the voice says what is under “The voice says”, and nothing is written on screen except what is under “On screen”.</span>
          </Notice>
        </div>
      )}

      {post.state === "voice" && (
        <div style={{ marginTop: 14 }}>
          <Notice tone="warn">
            <span>{post.note === "voice_failed" ? `The script is approved. ${NOT_MADE.voice_failed}` : "The script is approved, but the video has not been started."}</span>
          </Notice>
          {mayAct && ready?.ok && (
            <div className="ait-actions">
              <ActionButton action={continueVideoAction} fields={{ id: post.id }} busy="Starting…">
                Try again
              </ActionButton>
            </div>
          )}
        </div>
      )}

      {post.state === "making" && waitingOn && (
        <div style={{ marginTop: 14 }}>
          <Notice tone="warn">
            <span>
              {task?.stateReason === "budget_reached" ? "The task has reached its spending limit and is waiting for an answer." : "The task has a question and is waiting for an answer."} Nothing is spent while it waits.{" "}
              {soFar && "It has already handed in a video that passed the checks on the file: watch it below. If the task is stopped, that video is kept. "}
              <Link href={`/admin/ai-team/inbox/${waitingOn}`}>Answer it in the inbox</Link>
            </span>
          </Notice>
        </div>
      )}

      {post.state === "making" && !waitingOn && (
        <div style={{ marginTop: 14 }}>
          <Notice tone="info">
            <span>
              An AI employee is making it now. A video usually takes 30 to 50 minutes. This page reads itself again while it is open.{" "}
              {task && <Link href={`/admin/ai-team/tasks/${task.id}`}>See how the task is going</Link>}
            </span>
          </Notice>
        </div>
      )}

      {post.state === "not_made" && (
        <div style={{ marginTop: 14 }}>
          <Notice tone="warn">
            <span>
              {Object.hasOwn(NOT_MADE, post.note ?? "") ? NOT_MADE[post.note as keyof typeof NOT_MADE] : "The video was not made."}{" "}
              {task && post.note === "no_file" && <Link href={`/admin/ai-team/tasks/${task.id}`}>See what happened in the task</Link>}
            </span>
          </Notice>
        </div>
      )}

      {post.state === "ready" && post.note === ENDED_EARLY && (
        <div style={{ marginTop: 14 }}>
          <Notice tone="warn">
            <span>
              The task ended before the AI employee said it had finished: it reached its spending limit, or was stopped. This is the video it had handed in by then. It passed the checks on the file, but it may not be the last version it meant to
              make. {task && <Link href={`/admin/ai-team/tasks/${task.id}`}>See what happened in the task</Link>}
            </span>
          </Notice>
        </div>
      )}

      {post.state === "refused" && (
        <div style={{ marginTop: 14 }}>
          <Notice tone="info">
            <span>This script was refused, so nothing was made. The reason given: {post.note}</span>
          </Notice>
        </div>
      )}

      {file && ["ready", "making", "not_made"].includes(post.state) && (
        <Card title={post.state === "ready" ? "The video" : soFar ? "The video handed in so far" : "The video from the earlier attempt"} style={{ marginTop: 18 }}>
          {/* A file from our own storage, sent by this application to a signed-in person. */}
          <video key={version} controls playsInline preload="metadata" src={`${address}?v=${version}`} style={{ display: "block", width: "100%", maxWidth: 360, aspectRatio: "9 / 16", background: "#000", borderRadius: 12, margin: "0 auto" }} />
          <div className="ait-actions" style={{ justifyContent: "center" }}>
            <a href={`${address}?download=1&v=${version}`} className="pill pill-teal">
              Download the video ({megabytes(file.finalBytes ?? file.bytes)})
            </a>
          </div>

          <dl style={{ ...labelled, marginTop: 18 }}>
            <div>
              <dt className="adm-label">What this system checked</dt>
              <dd style={{ margin: 0 }}>
                The file is {file.width} by {file.height}, {(file.millis / 1000).toFixed(1)} seconds long, in the one format every platform takes, and exactly as long as the approved voice.
              </dd>
            </div>
            <div>
              <dt className="adm-label">The sound</dt>
              <dd style={{ margin: 0 }}>
                {file.finalPath
                  ? "Mixed by this system: the voice you approved, laid over the music the AI employee made. The voice in it is the approved take."
                  : file.scorePath
                    ? file.checks.mixProblem
                      ? `This system's own sound mix could not be done: ${MIX_PROBLEM[file.checks.mixProblem] ?? "it failed"}. This is the video as the AI employee handed it in, with its own mix of the voice and the music.`
                      : soFar
                        ? "This system's own sound mix is done once the task has ended. Until then this is the video as the AI employee handed it in."
                        : "This system's own sound mix has not been done yet. It is done within a few minutes. Until then this is the video as the AI employee handed it in."
                    : "The AI employee handed the video in without its music as a separate file, so this is its own mix of the voice and the music. This system has not checked the voice in it against the approved take."}
              </dd>
            </div>
            <div>
              <dt className="adm-label">The words on screen</dt>
              <dd style={{ margin: 0 }}>{file.checks.words ? <ScreenWords found={file.checks.words} /> : "Not checked against the script yet."}</dd>
            </div>
            <div>
              <dt className="adm-label">What it did not check</dt>
              <dd style={{ margin: 0 }}>{file.checks.words ? "The picture, and any words that came and went between two stills." : "The words on screen and the picture."} Watch the video through, with the script beside it, before you use it anywhere.</dd>
            </div>
          </dl>

          {mayAct && !soFar && !file.finalPath && file.scorePath && (
            <div className="ait-actions">
              <ActionButton action={mixVideoAction} fields={{ id: post.id }} busy="Mixing…" className="pill pill-ghost">
                {file.checks.mixProblem ? "Try the sound mix again" : "Mix the sound now"}
              </ActionButton>
            </div>
          )}
          {mayAct && !soFar && !file.checks.words && (
            <div className="ait-actions" style={{ alignItems: "center" }}>
              <ActionButton action={checkWordsAction} fields={{ id: post.id }} busy="Checking, about a minute…" className="pill pill-ghost">
                Check the words on screen
              </ActionButton>
              <span className="ait-facts">Costs about {likelyCents(file.millis)} cents.</span>
            </div>
          )}
          <p className="ait-facts" style={{ marginTop: 14 }}>
            The file is kept until {file.deleteAfter ? dateTime(file.deleteAfter) : "it is deleted"}, then deleted. Download it before then.{" "}
            {task && <Link href={`/admin/ai-team/tasks/${task.id}`}>The task that made it</Link>}
            {file.finalPath && (
              <>
                {" · "}
                <a href={`${address}?made=1&download=1&v=${file.sha256.slice(0, 12)}`}>Download it as it was handed in</a>
              </>
            )}
          </p>
        </Card>
      )}

      {video.outputs.length > 0 && <Posts outputs={video.outputs} videoId={post.id} who={who} mayPublish={mayPublish} mayCancel={can(actor, "aiteam:stop")} />}

      {posting.on.length > 0 && post.state === "ready" && file?.finalSha256 && mayPublish && (
        <Card title="Post it" subtitle="Watch the video through first, with the sound on. What you approve is this exact video with exactly the words below. The platforms are told that the voice was made by AI." style={{ marginTop: 18 }}>
          {stop.stopped ? (
            <Notice tone="warn">
              <span>All AI employees are stopped, so nothing can be posted.</span>
            </Notice>
          ) : (
            <>
              {words !== "right" && (
                <div style={{ marginBottom: 16 }}>
                  <Notice tone="warn">
                    <span>{words === "unchecked" ? "The words on screen have not been checked against the script. You can check them above, for a few cents." : "The words on screen differ from the script. Look at each one listed above in the video before you approve it."}</span>
                  </Notice>
                </div>
              )}
              <PostForm
                id={post.id}
                file={file.finalSha256}
                captions={post.captions}
                days={{ first: dayAhead(0), last: dayAhead(POSTING.daysAhead - 1) }}
                platforms={posting.on.map((key) => {
                  const held = video.outputs.find((o) => o.platform === key && (["approved", "sending", "unsure"].includes(o.state) || (["sent", "handed_over"].includes(o.state) && o.fileSha256 === file.finalSha256)));
                  const why = held ? "see above" : key !== "tiktok" && !posting.adapters[key] ? "not connected yet, tell the developer" : null;
                  return { key, why };
                })}
              />
            </>
          )}
        </Card>
      )}

      <Card title="The script" subtitle={`${script.scenes.length} scenes · ${wordsSpoken(script)} spoken words · ${post.narration ? `${post.narration.timings.seconds.toFixed(1)} seconds` : `about ${estimatedSeconds(script)} seconds`}`} style={{ marginTop: 18 }}>
        <dl style={labelled}>
          {script.idea && (
            <div>
              <dt className="adm-label">The idea</dt>
              <dd style={{ margin: 0 }}>{script.idea}</dd>
            </div>
          )}
          {script.scenes.map((scene, i) => (
            <div key={scene.id} style={{ borderTop: "1px solid var(--a-line)", paddingTop: 14 }}>
              <dt className="adm-label">Scene {i + 1}</dt>
              <dd style={{ margin: 0, display: "grid", gap: 8 }}>
                <p style={{ margin: 0 }}>
                  <strong>The voice says:</strong> {scene.say}
                </p>
                <div>
                  <strong>On screen:</strong>{" "}
                  {scene.show.length ? (
                    <ul style={{ margin: "4px 0 0", paddingLeft: 20 }}>
                      {scene.show.map((line, n) => (
                        <li key={n}>{line}</li>
                      ))}
                    </ul>
                  ) : (
                    "no words"
                  )}
                </div>
                {scene.see && (
                  <p className="ait-facts" style={{ margin: 0 }}>
                    What is seen: {scene.see}
                  </p>
                )}
                {scene.move && (
                  <p className="ait-facts" style={{ margin: 0 }}>
                    How it moves: {scene.move}
                  </p>
                )}
              </dd>
            </div>
          ))}
          {Object.keys(script.look).length > 0 && (
            <div style={{ borderTop: "1px solid var(--a-line)", paddingTop: 14 }}>
              <dt className="adm-label">The look of the whole video</dt>
              <dd style={{ margin: 0 }}>
                <ul style={{ margin: 0, paddingLeft: 20 }}>
                  {Object.entries(script.look).map(([name, note]) => (
                    <li key={name}>{name === "notes" ? note : `${name}: ${note}`}</li>
                  ))}
                </ul>
              </dd>
            </div>
          )}
        </dl>
      </Card>

      {post.state !== "refused" && (post.captions || mayAct) && (
        <Card title="The words to post with it" subtitle="For you to copy, or to start from, when you post the video. They are no part of what you approve, so you can change them at any time." style={{ marginTop: 18 }}>
          {post.captions ? <Captions captions={post.captions} /> : <p className="ait-facts" style={{ marginTop: 0 }}>None written yet.</p>}
          {mayAct && (
            <Fold summary={post.captions ? "Change these words" : "Write them"} style={{ marginTop: 16 }}>
              <CaptionsForm id={post.id} captions={post.captions} />
            </Fold>
          )}
        </Card>
      )}

      {post.state === "script" && mayAct && (
        <Card title="Approve this script" style={{ marginTop: 18 }}>
          {ready?.ok ? (
            <>
              <p style={{ marginTop: 0 }}>
                Approving it makes the voice, which costs about {voiceCost === 1 ? "1 cent" : `${voiceCost} cents`}, and gives the video to {ready.maker.name}, an AI employee, with a spending limit of {limit}. A video usually costs $7 to $10 and
                takes 30 to 50 minutes. Nothing is posted anywhere: you get a file to watch and download.
              </p>
              <ApproveScriptForm id={post.id} hash={post.scriptHash} action={approveScriptAction} label="Approve and make the video" />
            </>
          ) : (
            <Notice tone="warn">
              <span>{ready?.message ?? "A video cannot be started just now."} The script is saved, and can be approved once that is put right.</span>
            </Notice>
          )}
          <div className="ait-actions">
            <Link href={`/admin/ai-team/videos/${post.id}/edit`} className="pill pill-ghost">
              Change the script
            </Link>
          </div>
          <Fold summary="Refuse this script" style={{ marginTop: 16 }}>
            <RefuseScriptForm id={post.id} />
          </Fold>
        </Card>
      )}

      {(post.state === "not_made" || post.state === "ready") && mayAct && voiceFits && (
        <Card title="Make it again" style={{ marginTop: 18 }}>
          {ready?.ok ? (
            <>
              <p style={{ marginTop: 0 }}>
                A new attempt from the same approved script and the same voice, as a new task with a spending limit of {limit}. The voice is not made again.
                {file && " The video you have now is kept, and is shown here until the new one is handed in."}
              </p>
              <ActionButton action={makeAgainAction} fields={{ id: post.id }} busy="Starting…" className="pill pill-ghost">
                Make it again
              </ActionButton>
            </>
          ) : (
            <Notice tone="warn">
              <span>{ready?.message ?? "A video cannot be started just now."}</span>
            </Notice>
          )}
        </Card>
      )}
    </div>
  );
}
