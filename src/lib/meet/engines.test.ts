import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { HEALTHY, chooseEngine, enginesReady, moveProblem, type Health } from "./engines";
import { relayedOnly } from "./direct";
import { DEFAULT_SETTINGS } from "./rules";
import { passSeconds, readIceServers, turnConfig } from "./turn";
import { directUse } from "./usage";

const both = { livekit: true, direct: true };
const pick = (o: Partial<Parameters<typeof chooseEngine>[0]>) => chooseEngine({ mode: "automatic", ready: both, people: 2, kind: "session", health: HEALTHY, fallbackAt: 95, ...o })?.engine ?? null;

describe("choosing an engine", () => {
  it("stays with LiveKit until an administrator says otherwise", () => {
    assert.equal(DEFAULT_SETTINGS.engineMode, "livekit");
    assert.equal(DEFAULT_SETTINGS.directEnabled, false);
    assert.equal(DEFAULT_SETTINGS.failover, false);
    assert.equal(DEFAULT_SETTINGS.relayOnly, true);
    assert.deepEqual(enginesReady(DEFAULT_SETTINGS, both), { livekit: true, direct: false });
    assert.equal(pick({ mode: "livekit" }), "livekit");
  });
  it("automatic: two people direct, anything bigger on LiveKit", () => {
    assert.equal(pick({}), "direct");
    assert.equal(pick({ people: 3 }), "livekit");
    assert.equal(pick({ kind: "team", people: 1 }), "livekit");
  });
  it("never puts three people in a direct call, whatever is chosen", () => {
    assert.equal(pick({ mode: "direct", people: 3 }), "livekit");
    assert.equal(pick({ mode: "direct", people: 3, ready: { livekit: false, direct: true } }), null);
  });
  it("uses what there is, and says so when there is nothing", () => {
    assert.equal(pick({ mode: "livekit", ready: { livekit: false, direct: true } }), "direct");
    assert.equal(pick({ ready: { livekit: true, direct: false } }), "livekit");
    assert.equal(pick({ ready: { livekit: false, direct: false } }), null);
  });
  it("automatic: avoids an allowance that is nearly gone, or an engine that keeps failing", () => {
    const h = (o: Partial<Health>): Health => ({ ...HEALTHY, ...o });
    assert.equal(pick({ health: h({ relayPercent: 96 }) }), "livekit");
    assert.equal(pick({ kind: "team", people: 2, health: h({ livekitPercent: 96 }) }), "direct");
    assert.equal(pick({ health: h({ relayPercent: 96, livekitPercent: 97 }) }), "direct", "no better off on the other");
    assert.equal(pick({ health: h({ failed: { livekit: 0, direct: 4 }, worked: { livekit: 9, direct: 4 } }) }), "livekit");
    assert.equal(pick({ health: h({ failed: { livekit: 0, direct: 2 }, worked: { livekit: 0, direct: 0 } }) }), "direct", "two failures aren't an outage");
    assert.equal(pick({ health: h({ failed: { livekit: 0, direct: 3 }, worked: { livekit: 0, direct: 60 } }) }), "direct", "nor are three in sixty");
  });
  it("moves only when allowed, possible, and not again and again", () => {
    const now = new Date("2026-12-14T14:00:00Z");
    const move = (o: Partial<Parameters<typeof moveProblem>[0]> = {}) => moveProblem({ failover: true, to: "direct", ready: both, people: 2, moves: 0, lastMove: null, now, ...o });
    assert.equal(move(), null);
    assert.equal(move({ failover: false }), "off");
    assert.equal(move({ ready: { livekit: true, direct: false } }), "unavailable");
    assert.equal(move({ people: 3 }), "too_many_people");
    assert.equal(move({ to: "livekit", people: 3 }), null);
    assert.equal(move({ moves: 1, lastMove: new Date(now.getTime() - 5000) }), "too_often");
    assert.equal(move({ moves: 1, lastMove: new Date(now.getTime() - 60_000) }), null);
    assert.equal(move({ moves: 3, lastMove: new Date(now.getTime() - 600_000) }), "too_often");
  });
});

describe("relay passes", () => {
  it("needs both settings", () => {
    assert.equal(turnConfig({}), null);
    assert.equal(turnConfig({ CLOUDFLARE_TURN_KEY_ID: "abc" }), null);
    assert.equal(turnConfig({ CLOUDFLARE_TURN_KEY_ID: "../x", CLOUDFLARE_TURN_KEY_API_TOKEN: "t" }), null);
    assert.deepEqual(turnConfig({ CLOUDFLARE_TURN_KEY_ID: " abc ", CLOUDFLARE_TURN_KEY_API_TOKEN: "t" }), { keyId: "abc", token: "t" });
  });
  it("reads Cloudflare's answer, and nothing it doesn't recognise", () => {
    const turn = ["turn:turn.cloudflare.com:3478?transport=udp", "turns:turn.cloudflare.com:443?transport=tcp"];
    const servers = readIceServers({ iceServers: [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.cloudflare.com:53"] }, { urls: [...turn, "turn:turn.cloudflare.com:53?transport=udp", "https://evil.example"], username: "u", credential: "c" }] });
    assert.deepEqual(servers, [{ urls: ["stun:stun.cloudflare.com:3478"] }, { urls: turn, username: "u", credential: "c" }]);
    assert.deepEqual(readIceServers({ iceServers: { urls: [...turn], username: "u", credential: "c" } }), [{ urls: turn, username: "u", credential: "c" }], "the older, single form");
    assert.deepEqual(readIceServers(null), []);
  });
  it("lasts past the end of the meeting, within reason", () => {
    const now = new Date("2026-12-14T14:00:00Z");
    assert.equal(passSeconds(new Date("2026-12-14T15:05:00Z"), now), 65 * 60 + 1800);
    assert.equal(passSeconds(new Date("2026-12-14T13:00:00Z"), now), 1800);
    assert.equal(passSeconds(new Date("2026-12-16T13:00:00Z"), now), 6 * 3600);
  });
  it("relay only: no address of either person gets through, even from a page that tries", () => {
    const line = (typ: string) => JSON.stringify({ candidate: `candidate:1 1 udp 2122 192.0.2.7 5000 typ ${typ} raddr 192.168.1.4 rport 6000 generation 0`, sdpMid: "0" });
    assert.equal(relayedOnly(line("host")), null);
    assert.equal(relayedOnly(line("srflx")), null);
    assert.equal(relayedOnly(line("prflx")), null);
    assert.ok(relayedOnly(line("relay"))!.includes("raddr 0.0.0.0 rport 0"));
    const sdp = JSON.stringify({ type: "offer", sdp: ["v=0", "m=audio 9 UDP/TLS/RTP/SAVPF 111", "a=candidate:1 1 udp 1 192.168.1.4 5 typ host", "a=candidate:2 1 udp 1 203.0.113.5 5 typ relay raddr 192.168.1.4 rport 9", "a=mid:0", "a=rtpmap:111 opus/48000/2", "a=fmtp:111 useinbandfec=1", ""].join("\r\n") });
    const cleaned = relayedOnly(sdp)!;
    assert.ok(!cleaned.includes("192.168.1.4") && cleaned.includes("typ relay") && cleaned.includes("opus"));
    assert.equal(typeof JSON.parse(cleaned).sdp, "string");
  });
});

describe("what direct calls used", () => {
  const now = new Date("2026-12-14T14:00:00Z");
  const row = (route: string | null, receivedMb: number | null) => ({ meetingId: "m", joinedAt: new Date("2026-12-14T13:00:00Z"), leftAt: new Date("2026-12-14T13:50:00Z"), receivedMb, route });
  it("counts only relayed data against Cloudflare's allowance", () => {
    const u = directUse([row("relay", 500), row("relay", 300), row("direct", 900)], { relayIncludedGb: 1000 }, now);
    assert.deepEqual([u.relayGb, u.directGb, u.relayed, u.direct, u.meetings, Math.round(u.minutes)], [0.8, 0.9, 2, 1, 1, 150]);
    assert.ok(Math.abs(u.percent - 0.08) < 1e-9);
  });
  it("assumes the dearer route when a browser never said", () => {
    assert.ok(directUse([row(null, null)], { relayIncludedGb: 1000 }, now).relayGb > 0);
  });
});
