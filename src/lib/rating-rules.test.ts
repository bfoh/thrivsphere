import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DECLINE_REASONS,
  afterWithdraw,
  allowedDecisions,
  canEdit,
  canRate,
  canResubmit,
  clientStatusLine,
  excerpt,
  forHomepage,
  parseRating,
  publicName,
  ratingDeadline,
  ratingThanks,
  reviewContext,
  reviewFlags,
  summarise,
  starsLabel,
} from "./rating-rules";

const day = 86_400_000;
const ended = new Date("2026-12-01T11:00:00Z");
const appt = { status: "completed", startsAt: new Date("2026-12-01T10:00:00Z"), endsAt: ended, attendedAt: ended };

describe("canRate", () => {
  it("allows an attended session within 30 days", () => {
    assert.deepEqual(canRate(appt, new Date(ended.getTime() + 29 * day)), { ok: true });
  });
  it("refuses a session not marked attended", () => {
    for (const status of ["scheduled", "no_show", "cancelled_by_client", "cancelled_by_service", "pending_payment"]) {
      assert.equal(canRate({ ...appt, status }, ended).ok, false, status);
    }
  });
  it("closes 30 days after the session", () => {
    assert.equal(canRate(appt, new Date(ended.getTime() + 30 * day + 1)).ok, false);
  });
  it("counts from when it was marked attended, if that was later", () => {
    const late = new Date(ended.getTime() + 5 * day);
    assert.equal(ratingDeadline({ ...appt, attendedAt: late }).getTime(), late.getTime() + 30 * day);
  });
});

describe("parseRating", () => {
  const base = { stars: "4", comment: "", share: false, nameStyle: "", consent: false };
  it("needs only the stars for a private rating", () => {
    assert.deepEqual(parseRating(base), { ok: true, value: { stars: 4, comment: null, share: false, nameStyle: null } });
  });
  it("refuses stars outside 1–5", () => {
    for (const stars of ["0", "6", "", "3.5", "x"]) assert.equal(parseRating({ ...base, stars }).ok, false, stars);
  });
  it("tidies the comment and limits its length", () => {
    const r = parseRating({ ...base, comment: "  Kind  \r\n\r\n\r\n\r\nand clear  " });
    assert.ok(r.ok);
    assert.equal(r.value.comment, "Kind\n\nand clear");
    assert.equal(parseRating({ ...base, comment: "x".repeat(1001) }).ok, false);
  });
  it("needs a name style and explicit consent to share", () => {
    const r = parseRating({ ...base, share: true });
    assert.equal(r.ok, false);
    if (!r.ok) assert.deepEqual(Object.keys(r.errors).sort(), ["consent", "nameStyle"]);
    const ok = parseRating({ ...base, share: true, nameStyle: "initials", consent: true });
    assert.ok(ok.ok);
    assert.equal(ok.value.nameStyle, "initials");
  });
  it("ignores the name style when not sharing", () => {
    const r = parseRating({ ...base, nameStyle: "initials", consent: true });
    assert.ok(r.ok);
    assert.equal(r.value.nameStyle, null);
  });
});

describe("publicName", () => {
  it("uses the preferred first name and the legal surname's initial", () => {
    assert.equal(publicName("first_initial", "sam", "Samantha Jane Okafor"), "Sam O.");
    assert.equal(publicName("initials", "Sam", "Samantha Okafor"), "S.O.");
  });
  it("works with one name only", () => {
    assert.equal(publicName("first_initial", "Ade", null), "Ade");
    assert.equal(publicName("initials", "Ade", ""), "A.");
  });
  it("uses a surname from the preferred name when there's no legal name", () => {
    assert.equal(publicName("first_initial", "Jo Bloggs", null), "Jo B.");
  });
  it("can be anonymous", () => {
    assert.equal(publicName("anonymous", "Sam", "Samantha Okafor"), "A ThriveSphere client");
  });
});

describe("reviewFlags", () => {
  it("notices treatment claims", () => {
    assert.ok(reviewFlags("She cured my anxiety in three sessions").flags.includes("May make a treatment or outcome claim"));
    assert.ok(reviewFlags("Better than my therapy ever was").flags.includes("May make a treatment or outcome claim"));
  });
  it("notices conditions and medication", () => {
    assert.ok(reviewFlags("I was diagnosed with depression last year").flags.includes("Mentions a health condition or medication"));
  });
  it("puts risk first", () => {
    const r = reviewFlags("Some days I want to die");
    assert.equal(r.needsAttention, true);
  });
  it("notices personal details", () => {
    assert.ok(reviewFlags("Call me on 07700 900123").flags.includes("Contains a phone number"));
  });
  it("is quiet for an ordinary review", () => {
    assert.deepEqual(reviewFlags("Warm, practical and easy to talk to. My session felt worthwhile."), { flags: [], needsAttention: false });
    assert.deepEqual(reviewFlags(null), { flags: [], needsAttention: false });
  });
});

describe("moderation", () => {
  it("never touches a private rating or a withdrawn review", () => {
    assert.deepEqual(allowedDecisions("private"), []);
    assert.deepEqual(allowedDecisions("withdrawn"), []);
  });
  it("lets the team publish or hold back what's waiting, and take down what's published", () => {
    assert.deepEqual(allowedDecisions("pending"), ["publish", "decline"]);
    assert.deepEqual(allowedDecisions("published"), ["unpublish"]);
    assert.deepEqual(allowedDecisions("declined"), ["publish"]);
  });
  it("has no reason about the rating itself", () => {
    for (const [key, r] of Object.entries(DECLINE_REASONS)) {
      assert.doesNotMatch(`${key} ${r.label} ${r.client}`, /\b(?:negative|low|poor|bad|star|critic)/i, key);
    }
  });
  it("tells the client why, and whether they can send it again", () => {
    assert.match(clientStatusLine("declined", "personal_details"), /identify you/);
    assert.equal(canResubmit("declined", "personal_details"), true);
    assert.equal(canResubmit("declined", "safety"), false);
    assert.equal(canResubmit("published", null), false);
  });
});

describe("summarise", () => {
  it("averages to one decimal and counts each star", () => {
    const s = summarise([5, 4, 4, 1]);
    assert.equal(s.count, 4);
    assert.equal(s.average, 3.5);
    assert.deepEqual(s.distribution, [
      { stars: 5, n: 1 },
      { stars: 4, n: 2 },
      { stars: 3, n: 0 },
      { stars: 2, n: 0 },
      { stars: 1, n: 1 },
    ]);
  });
  it("has no average with no reviews", () => {
    assert.equal(summarise([]).average, null);
  });
});

describe("wording", () => {
  it("labels stars and context", () => {
    assert.equal(starsLabel(1), "1 out of 5 star");
    assert.equal(starsLabel(4), "4 out of 5 stars");
    assert.equal(reviewContext("intro", new Date("2026-12-10T10:00:00Z")), "Free introductory chat, December 2026");
  });
  it("puts help first when a comment suggests risk", () => {
    assert.match(ratingThanks(true, true), /Samaritans/);
    assert.match(ratingThanks(true, false), /before it goes on the website/);
    assert.match(ratingThanks(false, false), /only our team/);
  });
});

describe("what the client can change", () => {
  it("edits a private rating only while the window is open", () => {
    assert.equal(canEdit("private", null, true), true);
    assert.equal(canEdit("private", null, false), false);
  });
  it("edits a held-back review if they can fix it, whenever", () => {
    assert.equal(canEdit("declined", "personal_details", false), true);
    assert.equal(canEdit("declined", "safety", true), false);
  });
  it("can't rewrite one that's waiting or published", () => {
    assert.equal(canEdit("pending", null, true), false);
    assert.equal(canEdit("published", null, true), false);
  });
  it("takes a waiting review back to private and a published one down", () => {
    assert.equal(afterWithdraw("pending"), "private");
    assert.equal(afterWithdraw("published"), "withdrawn");
    assert.equal(afterWithdraw("private"), null);
    assert.equal(afterWithdraw("declined"), null);
  });
});

describe("the homepage", () => {
  const at = new Date("2026-12-10T10:00:00Z");
  const review = (id: string, stars: number, comment: string | null = "Fine.") => ({ id, stars, comment, publicName: "S.O.", kind: "session", sessionAt: at });

  it("shows the three newest, whatever their rating", () => {
    const h = forHomepage([review("a", 1), review("b", 5), review("c", 2), review("d", 5), review("e", 5)]);
    assert.deepEqual(h.cards.map((c) => c.id), ["a", "b", "c"]);
    assert.deepEqual(h.cards.map((c) => c.stars), [1, 5, 2]);
  });
  it("averages every published review, not only the ones shown", () => {
    const h = forHomepage([review("a", 5), review("b", 5), review("c", 5), review("d", 1), review("e", 1)]);
    assert.equal(h.count, 5);
    assert.equal(h.average, 3.4);
  });
  it("shows no average until there are five", () => {
    assert.equal(forHomepage([review("a", 5), review("b", 5), review("c", 5), review("d", 5)]).average, null);
    assert.deepEqual(forHomepage([]), { cards: [], count: 0, average: null });
  });
  it("labels each card and copes with no comment", () => {
    const [c] = forHomepage([review("a", 4, null)]).cards;
    assert.deepEqual(c, { id: "a", stars: 4, starsText: "4 out of 5 stars", text: null, cut: false, name: "S.O.", context: "Wellbeing support session, December 2026" });
  });
  it("cuts a long comment at a word and says so", () => {
    const long = "word ".repeat(80).trim();
    const e = excerpt(long);
    assert.equal(e.cut, true);
    assert.ok(e.text.length <= 261);
    assert.match(e.text, /word…$/);
    assert.deepEqual(excerpt("Short and kind."), { text: "Short and kind.", cut: false });
    assert.equal(excerpt("x".repeat(300)).text, `${"x".repeat(260)}…`);
    assert.equal(excerpt(`${"a".repeat(255)}, and more words here`).text, `${"a".repeat(255)}, and…`);
    // Punctuation left hanging at the cut is dropped.
    assert.equal(excerpt(`${"a".repeat(255)}, ${"b".repeat(40)}`).text, `${"a".repeat(255)}…`);
  });
});
