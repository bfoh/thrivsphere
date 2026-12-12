import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyAction, inboxUnread, initials, shortDate, sortRows, toRows } from "./list-rules";
import type { MessageSummary } from "./types";

const m = (id: string, over: Partial<MessageSummary> = {}): MessageSummary => ({
  id, threadId: id, subject: "Hi", from: { address: "a@x.org", name: "Ann" }, to: [], preview: "", date: "2026-12-01T10:00:00.000Z", unread: false, starred: false, hasAttachments: false, folder: "INBOX", state: "received", draftId: null, ...over,
});

describe("the list", () => {
  it("shows a conversation once, by its newest message", () => {
    const rows = toRows([m("a", { threadId: "t", date: "2026-12-01T10:00:00.000Z", unread: true }), m("b", { threadId: "t", date: "2026-12-02T10:00:00.000Z" }), m("c"), m("c")]);
    assert.deepEqual(rows.map((r) => [r.latest.id, r.messages.length, r.unread]), [["b", 2, true], ["c", 1, false]]);
  });
  it("keeps every draft separate", () => {
    assert.equal(toRows([m("a", { threadId: "t", state: "draft" }), m("b", { threadId: "t", state: "draft" })]).length, 2);
  });
  it("sorts by subject without minding Re:", () => {
    const rows = toRows([m("a", { subject: "Re: Zebra" }), m("b", { subject: "Re: Fwd: Apple" }), m("c", { subject: "Mango" })]);
    assert.deepEqual(sortRows(rows, "subject").map((r) => r.latest.id), ["b", "c", "a"]);
  });
  it("updates at once", () => {
    const list = [m("a", { unread: true }), m("b", { starred: true, unread: true, folder: "ARCHIVED" })];
    assert.equal(inboxUnread(list, new Set(["a", "b"])), 1);
    assert.equal(applyAction(list, new Set(["a"]), "read", "INBOX")[0].unread, false);
    assert.equal(applyAction(list, new Set(["a"]), "archive", "INBOX").length, 1);
    assert.equal(applyAction(list, new Set(["b"]), "unstar", "FLAGGED").length, 0);
  });
  it("writes dates the short way, in UK time", () => {
    const now = new Date("2026-07-01T12:00:00Z");
    assert.equal(shortDate("2026-07-01T08:05:00Z", now), "09:05");
    assert.equal(shortDate("2026-06-30T08:00:00Z", now), "30 Jun");
    assert.equal(shortDate("2025-06-30T08:00:00Z", now), "30 Jun 2025");
  });
  it("finds initials", () => {
    assert.deepEqual([initials("Ann Lee"), initials("ann@x.org"), initials("Cher"), initials("")], ["AL", "A", "C", "?"]);
  });
});
