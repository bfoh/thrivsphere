import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { facebook } from "./facebook";
import { platformsFromEnv, platformsOn } from ".";
import { instagram } from "./instagram";
import { PostError, type Adapter, type Outgoing, type SendTools } from "./types";
import { youtube } from "./youtube";

/** Made-up accounts and sign-ins. The replies follow the shapes on the platforms' own pages; nothing here reaches a platform. */
const TOKEN = "made-up-page-sign-in";
const OUT: Outgoing = { bytes: Buffer.from("a film"), caption: "Words to post", title: "A title", visibility: "private", aiLabel: true };

type Call = { method: string; url: string; headers: Record<string, string>; body: unknown };
type Reply = { status?: number; body?: unknown; headers?: Record<string, string> } | "no answer";

function line(replies: Reply[], o: { goOn?: boolean } = {}) {
  const calls: Call[] = [];
  let time = 0;
  const tools: SendTools = {
    http: async (url, init) => {
      const raw = init.body;
      calls.push({ method: init.method ?? "GET", url, headers: init.headers as Record<string, string>, body: raw instanceof Uint8Array ? Buffer.from(raw).toString() : typeof raw === "string" && raw.startsWith("{") ? JSON.parse(raw) : raw });
      assert.equal(init.redirect, "manual");
      const next = replies.shift();
      assert.ok(next, `nothing lined up for ${url}`);
      if (next === "no answer") throw new Error("socket hang up");
      return new Response(next.body === undefined ? null : JSON.stringify(next.body), { status: next.status ?? 200, headers: next.headers });
    },
    sleep: async (ms) => void (time += ms),
    clock: () => time,
    until: 60_000,
    goOn: async () => o.goOn ?? true,
  };
  return { calls, tools, left: replies };
}
const ends = (adapter: Adapter, tools: SendTools) =>
  adapter.send(OUT, tools).then(
    () => assert.fail("it should not have been posted"),
    (err) => {
      assert.ok(err instanceof PostError, String(err));
      assert.ok(!err.message.includes(TOKEN));
      return err;
    }
  );
/** No sign-in is ever in an address, where a log would keep it. */
const noSecretsInAddresses = (calls: Call[], ...secrets: string[]) => calls.forEach((c) => secrets.forEach((s) => assert.ok(!c.url.includes(s), c.url)));

describe("Instagram", () => {
  const adapter = instagram({ userId: "17000", token: TOKEN });
  const opened: Reply = { body: { id: "c1", uri: "https://rupload.facebook.com/ig-api-upload/v27.0/c1" } };
  const uploaded: Reply = { body: { success: true } };
  const finished: Reply = { body: { status_code: "FINISHED" } };

  it("opens a container, sends the file, waits until it is ready, publishes once and reads the link", async () => {
    const { calls, tools, left } = line([opened, uploaded, { body: { status_code: "IN_PROGRESS" } }, finished, { body: { id: "m1" } }, { body: { permalink: "https://www.instagram.com/reel/abc/" } }]);
    assert.deepEqual(await adapter.send(OUT, tools), { remoteId: "m1", url: "https://www.instagram.com/reel/abc/" });
    assert.equal(left.length, 0);
    assert.equal(calls[0].url, "https://graph.facebook.com/v27.0/17000/media");
    assert.deepEqual(calls[0].body, { media_type: "REELS", upload_type: "resumable", caption: "Words to post", is_ai_generated: true });
    assert.deepEqual([calls[1].headers.offset, calls[1].headers.file_size, calls[1].body], ["0", "6", "a film"]);
    assert.deepEqual([calls[4].url, calls[4].body], ["https://graph.facebook.com/v27.0/17000/media_publish", { creation_id: "c1" }]);
    noSecretsInAddresses(calls, TOKEN);
  });

  it("never publishes a file it could not send, that Instagram could not prepare, or after a stop", async () => {
    for (const [replies, goOn, kind] of [
      [[{ status: 400, body: { error: { message: `Bad request for ${TOKEN}` } } }], true, "not_posted"],
      [[opened, { status: 500 }], true, "not_posted"],
      [[opened, uploaded, { body: { status_code: "ERROR" } }], true, "not_posted"],
      [[opened, uploaded, ...Array(5).fill({ body: { status_code: "IN_PROGRESS" } })], true, "not_posted"],
      [[opened, uploaded, finished], false, "stopped"],
    ] as [Reply[], boolean, string][]) {
      const { calls, tools } = line([...replies], { goOn });
      assert.equal((await ends(adapter, tools)).kind, kind);
      assert.ok(!calls.some((c) => c.url.endsWith("media_publish")));
    }
  });

  it("does not send the file to an address that is not Meta's", async () => {
    const { calls, tools } = line([{ body: { id: "c1", uri: "https://elsewhere.test/c1" } }]);
    assert.equal((await ends(adapter, tools)).kind, "not_posted");
    assert.equal(calls.length, 1);
  });

  it("asks the container when publishing gets no answer, and is unsure when that does not settle it", async () => {
    const there = line([opened, uploaded, finished, "no answer", { body: { status_code: "PUBLISHED" } }]);
    assert.deepEqual(await adapter.send(OUT, there.tools), { remoteId: null, url: null });
    const unclear = line([opened, uploaded, finished, "no answer", finished, finished, finished, finished]);
    assert.equal((await ends(adapter, unclear.tools)).kind, "unsure");
    assert.equal(unclear.calls.filter((c) => c.url.endsWith("media_publish")).length, 1);
    // Meta's own faults arrive as if the request were wrong. They are not a no.
    for (const error of [{ code: -1 }, { code: 2 }, { code: 9, is_transient: true }]) {
      const fault: Reply = { status: 400, body: { error: { message: "Try later", ...error } } };
      assert.equal((await ends(adapter, line([opened, uploaded, finished, fault, finished, finished, finished, finished]).tools)).kind, "unsure");
      assert.deepEqual(await adapter.send(OUT, line([opened, uploaded, finished, fault, finished, { body: { status_code: "PUBLISHED" } }]).tools), { remoteId: null, url: null });
    }
    const no = line([opened, uploaded, finished, { status: 403, body: { error: { message: "Not allowed" } } }, finished]);
    const err = await ends(adapter, no.tools);
    assert.deepEqual([err.kind, err.message], ["not_posted", "Instagram did not take the video: it said: “Not allowed”. Nothing was posted."]);
  });
});

describe("Facebook", () => {
  const adapter = facebook({ pageId: "2000", token: TOKEN });
  const started: Reply = { body: { video_id: "v1", upload_url: "https://rupload.facebook.com/video-upload/v27.0/v1" } };
  const ok: Reply = { body: { success: true } };
  const status = (o: object): Reply => ({ body: { status: o } });
  const out = status({ video_status: "ready", publishing_phase: { status: "completed", publish_status: "published" } });

  it("starts, sends the file, finishes with the words, and waits until Facebook says it is out", async () => {
    const { calls, tools, left } = line([started, ok, ok, status({ video_status: "processing" }), out, { body: { permalink_url: "/reel/v1/" } }]);
    assert.deepEqual(await adapter.send(OUT, tools), { remoteId: "v1", url: "https://www.facebook.com/reel/v1/" });
    assert.equal(left.length, 0);
    assert.deepEqual(calls[0].body, { upload_phase: "start" });
    assert.deepEqual(calls[2].body, { upload_phase: "finish", video_id: "v1", video_state: "PUBLISHED", description: "Words to post", is_ai_generated: true });
    noSecretsInAddresses(calls, TOKEN);
  });

  it("does not finish after a stop, and is unsure once it has finished and Facebook has not said", async () => {
    const stopped = line([started, ok], { goOn: false });
    assert.equal((await ends(adapter, stopped.tools)).kind, "stopped");
    assert.equal(stopped.calls.length, 2);
    const slow = line([started, ok, "no answer", ...Array(5).fill(status({ video_status: "processing" }))]);
    assert.equal((await ends(adapter, slow.tools)).kind, "unsure");
    const broken = line([started, ok, ok, status({ video_status: "error" })]);
    assert.equal((await ends(adapter, broken.tools)).kind, "not_posted");
    const both = line([started, ok, ok, status({ video_status: "error", publishing_phase: { publish_status: "published" } })]);
    assert.equal((await ends(adapter, both.tools)).kind, "unsure");
  });

  it("goes on asking after a fault of Facebook's own, and does not take what was asked for as done", async () => {
    const fault: Reply = { status: 400, body: { error: { message: "An unknown error has occurred", code: 1 } } };
    const early = status({ publishing_phase: { status: "not_started", publish_status: "published" } });
    const { tools, left } = line([started, ok, fault, early, out, { body: {} }]);
    assert.deepEqual(await adapter.send(OUT, tools), { remoteId: "v1", url: null });
    assert.equal(left.length, 0);
    const no = line([started, ok, { status: 400, body: { error: { message: "Not allowed", code: 200 } } }]);
    assert.equal((await ends(adapter, no.tools)).kind, "not_posted");
  });
});

describe("YouTube", () => {
  const adapter = youtube({ channelId: "UC1", clientId: "client", clientSecret: "made-up-secret", refreshToken: "made-up-refresh" });
  const signedIn: Reply = { body: { access_token: TOKEN } };
  const mine: Reply = { body: { items: [{ id: "UC1" }] } };
  const started: Reply = { headers: { location: "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=u1" } };

  it("gives the words, who can see it and both labels, then sends the file", async () => {
    const { calls, tools } = line([signedIn, mine, started, { status: 201, body: { id: "yt1" } }]);
    assert.deepEqual(await adapter.send(OUT, tools), { remoteId: "yt1", url: "https://www.youtube.com/watch?v=yt1" });
    assert.deepEqual(calls[2].body, { snippet: { title: "A title", description: "Words to post" }, status: { privacyStatus: "private", selfDeclaredMadeForKids: false, containsSyntheticMedia: true } });
    assert.match(calls[2].url, /notifySubscribers=false$/);
    assert.equal(calls[2].headers["x-upload-content-length"], "6");
    assert.deepEqual([calls[3].method, calls[3].body], ["PUT", "a film"]);
    noSecretsInAddresses(calls, TOKEN, "made-up-secret", "made-up-refresh");
  });

  it("asks what arrived after a cut-off, without sending the video again", async () => {
    const all = line([signedIn, mine, started, "no answer", { status: 200, body: { id: "yt1" } }]);
    assert.equal((await adapter.send(OUT, all.tools)).remoteId, "yt1");
    assert.deepEqual([all.calls[4].headers["content-range"], all.calls[4].body], ["bytes */6", undefined]);
    for (const headers of [undefined, { range: "bytes=0-2" }]) assert.equal((await ends(adapter, line([signedIn, mine, started, "no answer", { status: 308, headers }]).tools)).kind, "not_posted");
    // Every byte is there and YouTube has not finished with it.
    assert.equal((await ends(adapter, line([signedIn, mine, started, "no answer", { status: 308, headers: { range: "bytes=0-5" } }]).tools)).kind, "unsure");
    for (const last of ["no answer", { status: 404 }] as Reply[]) assert.equal((await ends(adapter, line([signedIn, mine, started, { status: 503 }, last]).tools)).kind, "unsure");
  });

  it("says when its sign-in has run out, and sends nothing after a stop", async () => {
    const err = await ends(adapter, line([{ status: 400, body: { error: "invalid_grant" } }]).tools);
    assert.match(err.message, /sign-in to YouTube has run out/);
    const stopped = line([signedIn, mine, started], { goOn: false });
    assert.equal((await ends(adapter, stopped.tools)).kind, "stopped");
    assert.equal(stopped.calls.length, 3);
  });

  it("sends nothing when the sign-in is for another channel, or does not say which", async () => {
    for (const reply of [{ body: { items: [{ id: "UC2" }] } }, { body: { items: [] } }, { body: { items: [{ id: "UC1" }, { id: "UC2" }] } }, { status: 403, body: { error: { message: "Insufficient permission" } } }, "no answer"] as Reply[]) {
      const { calls, tools } = line([signedIn, reply]);
      assert.equal((await ends(adapter, tools)).kind, "not_posted");
      assert.equal(calls.length, 2);
    }
  });
});

describe("which platforms are on", () => {
  const full = { MEDIA_META_PAGE_ID: "1", MEDIA_META_PAGE_TOKEN: "t", MEDIA_IG_USER_ID: "2", MEDIA_YT_CHANNEL_ID: "UC1", MEDIA_YT_CLIENT_ID: "c", MEDIA_YT_CLIENT_SECRET: "s", MEDIA_YT_REFRESH_TOKEN: "r" };
  it("is off unless named, even with every sign-in in place", () => {
    for (const value of [undefined, "", " ", "1", "true", "all"]) assert.deepEqual(platformsFromEnv({ ...full, MEDIA_POSTING: value }), { on: [], adapters: {} });
    assert.deepEqual(platformsOn(" YouTube, instagram ,myspace"), ["instagram", "youtube"]);
  });
  it("has code only for a platform that is on and has all of its sign-in", () => {
    const some = platformsFromEnv({ ...full, MEDIA_IG_USER_ID: "", MEDIA_POSTING: "instagram,youtube,tiktok" });
    assert.deepEqual([some.on, Object.keys(some.adapters)], [["instagram", "youtube", "tiktok"], ["youtube"]]);
  });
  it("has no code that posts to TikTok", () => {
    assert.ok(!readdirSync(join(process.cwd(), "src/lib/ai-team/media/platforms")).some((f) => /tiktok/i.test(f)));
  });
});
