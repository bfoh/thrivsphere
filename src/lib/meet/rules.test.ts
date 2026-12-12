import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SETTINGS as S,
  MAX_REQUESTS,
  allowed,
  isWaitingNow,
  linkProblem,
  mayActOn,
  mayDo,
  mayEnterRoom,
  meetingPhase,
  onEntry,
  roomForBooking,
  sessionClock,
  type Admission,
  type MeetingRole,
  type Timing,
} from "./rules";
import { dueWarnings, nextPlanCost, summarise, usageMonth } from "./usage";

const at = (hhmm: string) => new Date(`2026-12-14T${hhmm}:00Z`);
const timing = (o: Partial<Timing> = {}): Timing => ({ startsAt: at("14:00"), endsAt: at("14:50"), extraMinutes: 0, appointmentStatus: "scheduled", endedAt: null, ...o });

describe("when a meeting is open", () => {
  it("opens 15 minutes before and closes 15 minutes after", () => {
    assert.equal(meetingPhase(timing(), S, at("13:44")), "early");
    assert.equal(meetingPhase(timing(), S, at("13:45")), "open");
    assert.equal(meetingPhase(timing(), S, at("15:04")), "open");
    assert.equal(meetingPhase(timing(), S, at("15:05")), "over");
  });
  it("follows the settings and any time the host added", () => {
    assert.equal(meetingPhase(timing(), { earlyMinutes: 5, graceMinutes: 0 }, at("13:50")), "early");
    assert.equal(meetingPhase(timing(), { earlyMinutes: 5, graceMinutes: 0 }, at("14:50")), "over");
    assert.equal(meetingPhase(timing({ extraMinutes: 10 }), S, at("15:10")), "open");
  });
  it("shuts for every appointment that is not a live booking, at any time", () => {
    for (const s of ["cancelled_by_client", "cancelled_by_service", "pending_payment", "something_new"]) {
      assert.equal(meetingPhase(timing({ appointmentStatus: s }), S, at("14:10")), "cancelled", s);
    }
    for (const s of ["completed", "no_show"]) assert.equal(meetingPhase(timing({ appointmentStatus: s }), S, at("14:10")), "ended", s);
  });
  it("stays shut once the host ends it", () => {
    assert.equal(meetingPhase(timing({ endedAt: at("14:30") }), S, at("14:31")), "ended");
  });
});

describe("the waiting room", () => {
  const p = (admission: Admission, requests = 1) => ({ role: "participant" as MeetingRole, admission, requests });
  it("lets only the host walk in", () => {
    assert.deepEqual(onEntry(null, "host", false), { to: "admitted" });
    for (const role of ["cohost", "participant", "guest"] as const) assert.equal(onEntry(null, role, false).to, "waiting", role);
  });
  it("brings an admitted person straight back, even to a locked meeting", () => {
    assert.deepEqual(onEntry(p("admitted"), "participant", true), { to: "admitted" });
  });
  it("never counts a refresh as a new request", () => {
    assert.deepEqual(onEntry(p("waiting"), "participant", false), { to: "waiting", countsAsRequest: false });
  });
  it("makes someone removed, refused or gone wait to be admitted again", () => {
    for (const a of ["removed", "rejected", "left"] as const) assert.deepEqual(onEntry(p(a), "participant", false), { to: "waiting", countsAsRequest: true }, a);
  });
  it("stops repeated asking, and everyone new when locked", () => {
    assert.deepEqual(onEntry(p("rejected", MAX_REQUESTS), "participant", false), { to: "refused", reason: "too_many" });
    assert.deepEqual(onEntry(null, "participant", true), { to: "refused", reason: "locked" });
    assert.deepEqual(onEntry(p("waiting"), "participant", true), { to: "refused", reason: "locked" });
  });
  it("gives a room pass only to the admitted, only while open", () => {
    for (const a of ["waiting", "rejected", "removed", "left"] as const) {
      for (const role of ["cohost", "participant", "guest"] as const) assert.equal(mayEnterRoom("open", { role, admission: a }), false, `${role} ${a}`);
    }
    assert.equal(mayEnterRoom("open", null), false);
    assert.equal(mayEnterRoom("open", { role: "guest", admission: "admitted" }), true);
    for (const phase of ["early", "ended", "over", "cancelled"] as const) assert.equal(mayEnterRoom(phase, { role: "host", admission: "admitted" }), false, phase);
  });
  it("forgets someone whose page went quiet", () => {
    assert.equal(isWaitingNow({ admission: "waiting", seenAt: at("14:00") }, new Date(at("14:00").getTime() + 30_000)), true);
    assert.equal(isWaitingNow({ admission: "waiting", seenAt: at("14:00") }, at("14:02")), false);
  });
});

describe("host controls", () => {
  it("refuses clients and guests everything", () => {
    for (const a of ["admit", "reject", "remove", "mute", "ask_unmute", "permissions", "lock", "invite", "cohost", "extend", "end", "reopen"] as const) {
      assert.equal(mayDo("participant", a), false, a);
      assert.equal(mayDo("guest", a), false, a);
      assert.equal(mayDo("host", a), true, a);
    }
  });
  it("keeps ending, extending and choosing co-hosts for the host", () => {
    for (const a of ["cohost", "extend", "end", "reopen"] as const) assert.equal(mayDo("cohost", a), false, a);
    assert.equal(mayDo("cohost", "admit"), true);
  });
  it("protects the host and other co-hosts from a co-host", () => {
    assert.equal(mayActOn("cohost", "host"), false);
    assert.equal(mayActOn("cohost", "cohost"), false);
    assert.equal(mayActOn("cohost", "guest"), true);
    assert.equal(mayActOn("host", "cohost"), true);
    assert.equal(mayActOn("host", "host"), false);
  });
  it("lets a person's own setting beat the meeting's, and never limits a host", () => {
    const m = { shareEnabled: false, chatEnabled: true };
    assert.deepEqual(allowed({ role: "participant", canShare: null, canChat: null }, m), { share: false, chat: true });
    assert.deepEqual(allowed({ role: "participant", canShare: true, canChat: false }, m), { share: true, chat: false });
    assert.deepEqual(allowed({ role: "host", canShare: false, canChat: false }, m), { share: true, chat: true });
  });
});

describe("the practitioner's countdown", () => {
  it("warns in the last five minutes only", () => {
    assert.deepEqual(sessionClock(at("14:50"), at("14:30")), { minutesLeft: 20, overBy: 0, warn: false });
    assert.deepEqual(sessionClock(at("14:50"), at("14:45")), { minutesLeft: 5, overBy: 0, warn: true });
    assert.deepEqual(sessionClock(at("14:50"), at("14:53")), { minutesLeft: 0, overBy: 3, warn: false });
  });
});

describe("links to other providers", () => {
  it("checks the link is for the provider chosen", () => {
    assert.equal(linkProblem("google_meet", "https://meet.google.com/abc-defg-hij"), null);
    assert.equal(linkProblem("zoom", "https://us02web.zoom.us/j/1"), null);
    assert.ok(linkProblem("zoom", "https://meet.google.com/abc"));
    assert.ok(linkProblem("google_meet", "https://meet.google.com.evil.test/abc"));
    assert.ok(linkProblem("zoom", "https://evilzoom.us/j/1"));
    assert.ok(linkProblem("external_link", "http://example.org"));
    assert.ok(linkProblem("external_link", "javascript:alert(1)"));
  });
});

describe("the room a booking gets", () => {
  const thriv = { provider: "thrivmeet", link: "own" } as const;
  it("follows the practitioner's default, with their own link as backup", () => {
    assert.deepEqual(roomForBooking(thriv, null, true), thriv);
    assert.deepEqual(roomForBooking({ provider: "zoom", link: "z" }, null, true), { provider: "zoom", link: "z" });
  });
  it("uses their own link while ThrivMeet can't take bookings", () => {
    assert.deepEqual(roomForBooking(thriv, null, false), { provider: "external_link", link: "own" });
  });
  it("keeps a choice made by hand when the session is moved", () => {
    assert.deepEqual(roomForBooking(thriv, { provider: "zoom", link: "z" }, true), { provider: "zoom", link: "z" });
    assert.deepEqual(roomForBooking({ provider: "external_link", link: "new" }, { provider: "thrivmeet", link: null }, true), { provider: "thrivmeet", link: "new" });
  });
  it("gives a moved session the current default link, or the one it had", () => {
    assert.equal(roomForBooking({ provider: "external_link", link: "new" }, { provider: "external_link", link: "old" }, true).link, "new");
    assert.equal(roomForBooking({ provider: "external_link", link: null }, { provider: "external_link", link: "old" }, true).link, "old");
  });
});

describe("usage", () => {
  const now = new Date("2026-12-11T00:00:00Z");
  const row = (meetingId: string, from: string, to: string | null, receivedMb: number | null = null) => ({
    meetingId, joinedAt: new Date(`2026-12-10T${from}:00Z`), leftAt: to ? new Date(`2026-12-10T${to}:00Z`) : null, receivedMb,
  });
  it("adds up minutes, data, meetings and the busiest moment", () => {
    const u = summarise([row("a", "10:00", "10:50", 600), row("a", "10:00", "10:50"), row("b", "10:40", "11:00", 100)], S, now);
    assert.equal(Math.round(u.minutes), 120);
    assert.equal(u.gb, (600 + 50 * 12 + 100) / 1000);
    assert.equal(u.meetings, 2);
    assert.equal(u.averageMinutes, 35);
    assert.equal(u.peak, 3);
    assert.equal(Math.round(u.percent * 10) / 10, 2.6);
    assert.equal(Math.round(u.projectedMinutes), 372);
  });
  it("counts at least ten seconds, and never counts a lost goodbye for ever", () => {
    assert.equal(summarise([row("a", "10:00", "10:00")], S, now).minutes, 10 / 60);
    assert.equal(summarise([row("a", "10:00", null)], S, new Date("2026-12-20T00:00:00Z")).minutes, 360);
  });
  it("is empty rather than NaN with nothing to count", () => {
    const u = summarise([], S, now);
    for (const v of Object.values(u)) assert.ok(Number.isFinite(v));
  });
  it("uses the calendar month in UTC", () => {
    assert.equal(usageMonth(new Date("2026-12-31T23:59:00Z")).key, "2026-12");
    assert.equal(usageMonth(new Date("2027-01-01T00:00:00Z")).key, "2027-01");
  });
  it("sends each warning once", () => {
    assert.deepEqual(dueWarnings(76, S.warnAt, []), [50, 75]);
    assert.deepEqual(dueWarnings(76, S.warnAt, [50, 75]), []);
    assert.deepEqual(dueWarnings(49.9, S.warnAt, []), []);
  });
  it("prices the next plan", () => {
    assert.equal(nextPlanCost(6000, 60), 50);
    assert.equal(nextPlanCost(160_000, 300), 50 + 5 + 6);
  });
});
