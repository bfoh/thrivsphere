import { before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { can, type Actor } from "@/lib/authz";
import { addSharedMailbox, createSharedMailbox, disconnect, joinInLark, leaveInLark, readSignatures, removeMailAccess, removeSharedMailbox, saveSignature, setSharedAccess, sharedMailboxesToAdd, signatureHtml, upkeep } from "./accounts";
import { readBook, remember } from "./address-book";
import { addStaffAddress, giveStaffAddress, staffAddresses } from "./staff-addresses";
import { composeSchema, type ComposeInput } from "./compose";
import { MailError } from "./errors";
import { MAX_TOTAL_BYTES, PART_BYTES } from "./files";
import { SEND_LIMITS, proxiedImage } from "./service";
import { noteNewMail, usageThisMonth } from "./state";
import { world } from "./testing/setup";
import { findConnection } from "./token-manager";
import { purgeUploads, startUpload, storePart } from "./uploads";

type World = Awaited<ReturnType<typeof world>>;
const INFO = "info@thrivsphere.org";
const PATIENCE = "patience@thrivsphere.org";
const LUCY = "lucy@thrivsphere.org";

let w: World;
let patience: Actor;
let lucy: Actor;

const refused = (code: string) => (err: unknown) => err instanceof MailError && err.code === code;
const write = (over: Partial<ComposeInput> = {}) => composeSchema.parse({ kind: "new", to: "ann@example.org", subject: "Hi", html: "<p>Hello</p>", ...over });
const sending = (over: Partial<ComposeInput> = {}) => ({ ...write(over), sendId: randomUUID() });
const calls = (path: RegExp, method?: string) => w.lark.calls.filter((c) => path.test(c.path) && (!method || c.method === method));

before(() => {
  // Nothing here may read real settings.
  for (const name of Object.keys(process.env)) if (name.startsWith("LARK_")) delete process.env[name];
});

beforeEach(async () => {
  w = await world();
  patience = await w.staff("Patience", "founder");
  lucy = await w.staff("Lucy");
  w.lark.addPerson(PATIENCE, [INFO]);
  w.lark.addPerson(LUCY, [INFO]);
});

const connectBoth = async () => {
  await w.connect(patience, PATIENCE);
  await w.connect(lucy, LUCY);
};
const shareInfo = async () => {
  await connectBoth();
  const { id } = await addSharedMailbox(w.ctx, patience, { address: INFO, name: "ThriveSphere Wellbeing" });
  return id;
};

describe("connecting an account", () => {
  it("keeps the mailbox Lark names, with tokens encrypted", async () => {
    assert.deepEqual(await w.connect(patience, PATIENCE), { address: PATIENCE, reconnected: false });
    const row = (await findConnection(w.db, patience.userId))!;
    assert.equal(row.address, PATIENCE);
    assert.ok(!JSON.stringify(row).includes("u-access") && !JSON.stringify(row).includes("ur-refresh"));
  });
  it("refuses a mailbox elsewhere, and ends that sign-in", async () => {
    w.lark.addPerson("patience@gmail.test");
    await assert.rejects(w.connect(patience, "patience@gmail.test"), /@thrivsphere\.org account/);
    assert.equal(await findConnection(w.db, patience.userId), null);
    assert.equal(w.lark.revoked.length, 1);
  });
  it("refuses a colleague's mailbox that is already connected", async () => {
    await w.connect(patience, PATIENCE);
    await assert.rejects(w.connect(lucy, PATIENCE), /already connected/);
  });
  it("won't quietly swap one mailbox for another", async () => {
    await w.connect(patience, PATIENCE);
    await assert.rejects(w.connect(patience, LUCY), /Disconnect first/);
    assert.equal((await findConnection(w.db, patience.userId))!.address, PATIENCE);
  });
  it("disconnecting deletes the tokens here and ends them at Lark", async () => {
    await w.connect(patience, PATIENCE);
    assert.deepEqual(await disconnect(w.ctx, patience.userId), { address: PATIENCE });
    assert.equal(await findConnection(w.db, patience.userId), null);
    assert.equal(w.lark.revoked.length, 1);
    await assert.rejects(w.as(patience).folders("personal"), refused("not_connected"));
  });
});

describe("keeping the sign-in alive", () => {
  beforeEach(() => w.connect(patience, PATIENCE));
  const later = (hours: number) => (w.clock.now = new Date(w.clock.now.getTime() + hours * 3_600_000));

  it("renews once when many requests arrive together", async () => {
    later(3);
    await Promise.all(Array.from({ length: 8 }, () => w.as(patience).folders("personal")));
    assert.equal(w.lark.refreshes, 1);
    assert.equal((await findConnection(w.db, patience.userId))!.tokenVersion, 2);
  });
  it("renews when Lark refuses a token early", async () => {
    w.lark.access.clear();
    await w.as(patience).folders("personal");
    assert.equal(w.lark.refreshes, 1);
  });
  it("asks for a reconnection when the sign-in is over, and works after it", async () => {
    w.lark.access.clear();
    w.lark.refresh.clear();
    await assert.rejects(w.as(patience).folders("personal"), refused("reconnect"));
    assert.equal((await findConnection(w.db, patience.userId))!.status, "needs_reconnect");
    const before = w.lark.refreshes;
    await assert.rejects(w.as(patience).folders("personal"), refused("reconnect"));
    assert.equal(w.lark.refreshes, before, "doesn't keep asking Lark");
    assert.equal((await w.connect(patience, PATIENCE)).reconnected, true);
    await w.as(patience).folders("personal");
  });
  it("a bad minute at Lark doesn't end the connection", async () => {
    later(3);
    const broken = { ...w.ctx, fetcher: (async () => new Response("bad gateway", { status: 502 })) as typeof fetch };
    const { refreshConnection } = await import("./token-manager");
    await assert.rejects(refreshConnection(w.db, (await findConnection(w.db, patience.userId))!, broken), refused("unavailable"));
    assert.equal((await findConnection(w.db, patience.userId))!.status, "active");
    await w.as(patience).folders("personal");
  });
  it("the daily job renews unused sign-ins", async () => {
    later(24);
    const r = await upkeep(w.ctx, w.files);
    assert.equal(r.renewed, 1);
    later(24 * 6);
    await w.as(patience).folders("personal");
  });
});

describe("reading", () => {
  beforeEach(() => w.connect(patience, PATIENCE));

  it("lists a folder newest first, in pages, in two calls", async () => {
    for (let i = 0; i < 25; i++) w.lark.addMessage(PATIENCE, { subject: `No ${i}` });
    w.lark.calls = [];
    const first = await w.as(patience).list("personal", { folder: "INBOX", unread: false });
    assert.equal(w.lark.calls.length, 2);
    assert.equal(first.messages.length, 20);
    assert.equal(first.messages[0].subject, "No 24");
    assert.equal(first.messages[0].unread, true);
    const second = await w.as(patience).list("personal", { folder: "INBOX", unread: false, page: first.nextPage! });
    assert.equal(second.messages.length, 5);
    assert.equal(second.nextPage, null);
    assert.equal(new Set([...first.messages, ...second.messages].map((m) => m.id)).size, 25);
  });
  it("shows the line under a subject as Lark sends it: plain words, whatever they look like", async () => {
    const said = ["Test", "Hello, can I book?", "ThankYouVeryMuch", "https://example.org/a"];
    said.forEach((text, i) => w.lark.addMessage(PATIENCE, { message_id: `p${i}`, text }));
    // As the documentation has it.
    w.lark.addMessage(PATIENCE, { message_id: "coded", body_preview: Buffer.from("Dear Patience, café at 3?").toString("base64url") });
    const shown = new Map((await w.as(patience).list("personal", { folder: "INBOX", unread: false })).messages.map((m) => [m.id, m.preview]));
    assert.deepEqual(said.map((_, i) => shown.get(`p${i}`)), said);
    assert.equal(shown.get("coded"), "Dear Patience, café at 3?");
  });
  it("lists each folder with its own folders under it", async () => {
    const folder = (id: string, name: string, parent?: string) => ({ id, name, type: 2, parent });
    w.lark.box(PATIENCE).folders.push(folder("a", "Patience"), folder("b", "Lucy"), folder("b1", "Inbox", "b"), folder("a1", "Inbox", "a"), folder("a2", "Sent", "a"), folder("a11", "Old", "a1"));
    const shown = (await w.as(patience).folders("personal")).filter((f) => !f.system);
    assert.deepEqual(shown.map((f) => [f.id, f.depth]), [["a", 0], ["a1", 1], ["a11", 2], ["a2", 1], ["b", 0], ["b1", 1]]);
  });
  it("opens a conversation, oldest first, cleaned, with pictures held back", async () => {
    w.lark.addMessage(PATIENCE, { message_id: "a", thread_id: "t", html: "<p>First</p>" });
    w.lark.addMessage(PATIENCE, {
      message_id: "b",
      thread_id: "t",
      html: `<p>Second</p><script>alert(1)</script><img src="https://track.test/o.gif"><img src="cid:logo">`,
      attachments: [
        { id: "att1", filename: "logo.png", is_inline: true, cid: "logo" },
        { id: "att2", filename: "invoice.pdf.exe" },
        { id: "att3", filename: "letter.pdf" },
      ],
    });
    w.lark.addMessage(PATIENCE, { message_id: "c", thread_id: "t", message_state: 3 });
    const { messages, handling } = await w.as(patience).thread("personal", { threadId: "t", messageId: "b", folder: "INBOX" });
    assert.deepEqual(messages.map((m) => m.id), ["a", "b"]);
    const b = messages[1];
    assert.doesNotMatch(b.document, /alert|<script/);
    assert.equal(b.remoteImages, 1);
    assert.ok(b.document.includes(proxiedImage("https://track.test/o.gif").replace("&", "&amp;")));
    assert.doesNotMatch(b.document, /\ssrc="http/);
    assert.deepEqual(b.inlineImages, [{ cid: "logo", attachmentId: "att1" }]);
    assert.deepEqual(b.attachments.map((a) => [a.filename, a.risky, a.preview]), [["invoice.pdf.exe", true, false], ["letter.pdf", false, true]]);
    assert.equal(handling, null);
  });
  it("still opens a message when the conversation can't be fetched", async () => {
    w.lark.addMessage(PATIENCE, { message_id: "a" });
    w.lark.faults.push({ match: (_m, p) => p.includes("/threads/"), reply: () => Response.json({ code: 1234034 }, { status: 404 }) });
    assert.equal((await w.as(patience).thread("personal", { threadId: "t-a", messageId: "a", folder: "INBOX" })).messages.length, 1);
  });
  it("searches, keeping Lark's order", async () => {
    w.lark.addMessage(PATIENCE, { message_id: "x1", subject: "Invoice one" });
    w.lark.addMessage(PATIENCE, { message_id: "x2", subject: "Other" });
    w.lark.addMessage(PATIENCE, { message_id: "x3", subject: "Invoice two" });
    const r = await w.as(patience).search("personal", { text: "invoice", folder: "INBOX", after: "2026-12-01", hasAttachment: true });
    assert.deepEqual(r.messages.map((m) => m.id), ["x1", "x3"]);
    assert.deepEqual(calls(/\/search$/)[0].body, { query: "invoice", filter: { folder: ["inbox"], has_attachment: true, create_time: { start_time: "2026-12-01T00:00:00Z", end_time: "2026-12-12T10:00:00Z" } } });
  });
  it("passes attachments through without the token, and only with our own link", async () => {
    w.lark.addMessage(PATIENCE, { message_id: "a", attachments: [{ id: "att", filename: "letter.pdf" }] });
    w.lark.files.set("att", Buffer.from("%PDF"));
    const { messages } = await w.as(patience).thread("personal", { threadId: "t-a", messageId: "a", folder: "INBOX" });
    const file = await w.as(patience).attachment("personal", "a", "att", messages[0].attachments[0].token);
    assert.equal(file.filename, "letter.pdf");
    assert.equal(await new Response(file.body).text(), "%PDF");
    await assert.rejects(w.as(patience).attachment("personal", "a", "other", messages[0].attachments[0].token), refused("not_found"));
  });
  it("marks, stars, files and bins, and keeps the badge right", async () => {
    const ids = Array.from({ length: 25 }, () => w.lark.addMessage(PATIENCE, {}).message_id!);
    const mail = w.as(patience);
    await mail.folders("personal");
    const unread = async () => (await mail.status()).mailboxes[0].unread;
    assert.equal(await unread(), 25);
    await mail.modify("personal", { ids, threadIds: [], action: "read", inboxUnread: 25 });
    assert.equal(calls(/batch_modify$/).length, 2, "in twenties, as Lark allows");
    assert.equal(await unread(), 0);
    await mail.modify("personal", { ids: [ids[0]], threadIds: [], action: "star", inboxUnread: 0 });
    assert.equal((await mail.list("personal", { folder: "FLAGGED", unread: false })).messages[0].id, ids[0]);
    await mail.modify("personal", { ids: [ids[1]], threadIds: [], action: "archive", inboxUnread: 0 });
    await mail.modify("personal", { ids: [ids[2]], threadIds: [], action: "trash", inboxUnread: 0 });
    const where = (id: string) => w.lark.box(PATIENCE).messages.find((m) => m.message_id === id)!.folder_id;
    assert.deepEqual([where(ids[1]), where(ids[2])], ["ARCHIVED", "TRASH"]);
    await assert.rejects(mail.modify("personal", { ids: [ids[3]], threadIds: [], action: "move", folder: "gone", inboxUnread: 0 }), refused("not_found"));
  });
});

describe("who can open what", () => {
  it("a person's own mailbox is the only private one they can name", async () => {
    await connectBoth();
    w.lark.addMessage(PATIENCE, { message_id: "secret", subject: "Private" });
    const mail = w.as(lucy);
    assert.equal((await mail.list("personal", { folder: "INBOX", unread: false })).messages.length, 0);
    for (const key of [PATIENCE, patience.userId, "me", "", "../me", randomUUID()]) await assert.rejects(mail.list(key, { folder: "INBOX", unread: false }), refused("no_access"), key);
    await assert.rejects(mail.message("personal", "secret"), refused("not_found"));
    // Lark was only ever asked about Lucy's own mailbox.
    assert.ok(w.lark.calls.filter((c) => !c.path.startsWith("/user_mailboxes/me/")).length === 0);
  });
  it("a shared mailbox needs a grant here", async () => {
    const id = await shareInfo();
    await w.as(patience).list(id, { folder: "INBOX", unread: false });
    await assert.rejects(w.as(lucy).list(id, { folder: "INBOX", unread: false }), refused("no_access"));
    await assert.rejects(w.as(lucy).send(id, sending()), refused("no_access"));
    await setSharedAccess(w.db, patience, { mailboxId: id, userId: lucy.userId, allowed: true });
    await w.as(lucy).list(id, { folder: "INBOX", unread: false });
    await setSharedAccess(w.db, patience, { mailboxId: id, userId: lucy.userId, allowed: false });
    await assert.rejects(w.as(lucy).list(id, { folder: "INBOX", unread: false }), refused("no_access"));
  });
  it("and membership in Lark, checked every time", async () => {
    const id = await shareInfo();
    await setSharedAccess(w.db, patience, { mailboxId: id, userId: lucy.userId, allowed: true });
    w.lark.people.get(LUCY)!.member = [];
    await assert.rejects(w.as(lucy).list(id, { folder: "INBOX", unread: false }), refused("no_access"));
  });
  it("someone blocked or no longer staff can do nothing, whatever is stored", async () => {
    const id = await shareInfo();
    for (const actor of [{ ...patience, status: "suspended" as const }, { ...patience, role: "client" as const }]) {
      await assert.rejects(w.as(actor).list("personal", { folder: "INBOX", unread: false }), refused("no_access"));
      await assert.rejects(w.as(actor).list(id, { folder: "INBOX", unread: false }), refused("no_access"));
      assert.deepEqual((await w.as(actor).status()).mailboxes, []);
    }
  });
  it("leaving removes the connection and every grant", async () => {
    const id = await shareInfo();
    await removeMailAccess(w.db, patience.userId, w.ctx);
    assert.equal(await findConnection(w.db, patience.userId), null);
    await assert.rejects(w.as(patience).list(id, { folder: "INBOX", unread: false }), refused("no_access"));
  });
  it("the daily job catches anyone missed", async () => {
    await connectBoth();
    await w.db.update(w.schema.users).set({ status: "deleted" }).where(eq(w.schema.users.id, lucy.userId));
    assert.equal((await upkeep(w.ctx, w.files)).removed, 1);
    assert.equal(await findConnection(w.db, lucy.userId), null);
  });
  it("a colleague's own mailbox can't be set up as shared", async () => {
    await connectBoth();
    assert.deepEqual(await sharedMailboxesToAdd(w.ctx, patience), [INFO]);
    await assert.rejects(addSharedMailbox(w.ctx, patience, { address: LUCY, name: "Lucy" }), refused("invalid"));
  });
  it("clients and former staff can't be given a shared mailbox", async () => {
    const id = await shareInfo();
    for (const other of [await w.staff("Client", "client"), await w.staff("Gone", "practitioner", "deleted")]) {
      await assert.rejects(setSharedAccess(w.db, patience, { mailboxId: id, userId: other.userId, allowed: true }), refused("invalid"));
    }
  });
  it("removing a shared mailbox here closes it for everyone", async () => {
    const id = await shareInfo();
    assert.equal(await removeSharedMailbox(w.db, id), INFO);
    await assert.rejects(w.as(patience).folders(id), refused("no_access"));
  });
});

describe("sending", () => {
  beforeEach(() => w.connect(patience, PATIENCE));
  const sent = (address = PATIENCE) => w.lark.box(address).sent;

  it("sends from the person's own address", async () => {
    assert.deepEqual(await w.as(patience).send("personal", sending({ cc: "Bob <bob@example.org>" })), { alreadySent: false });
    assert.match(sent()[0], /^From: Patience <patience@thrivsphere\.org>/m);
    assert.match(sent()[0], /^Cc: Bob <bob@example\.org>/m);
  });
  it("pressing Send twice sends once", async () => {
    const email = sending();
    assert.deepEqual(await w.as(patience).send("personal", email), { alreadySent: false });
    assert.deepEqual(await w.as(patience).send("personal", email), { alreadySent: true });
    assert.equal(sent().length, 1);
  });
  it("two presses at the same moment send once", async () => {
    const email = sending();
    const results = await Promise.allSettled([w.as(patience).send("personal", email), w.as(patience).send("personal", email)]);
    assert.ok(results.some((r) => r.status === "fulfilled"));
    assert.equal(sent().length, 1);
  });
  it("an answer lost on the way back doesn't send it again", async () => {
    w.lark.faults.push({ match: (_m, p) => p.endsWith("/send"), after: true, reply: () => Promise.reject(new TypeError("network")) });
    assert.deepEqual(await w.as(patience).send("personal", sending()), { alreadySent: true });
    assert.equal(sent().length, 1);
  });
  it("says so when it can't be sure, and the next press settles it", async () => {
    const email = sending();
    const lost = { match: (_m: string, p: string) => p.endsWith("/send"), reply: () => new Response("bad gateway", { status: 502 }) };
    w.lark.faults.push({ ...lost, after: true }, lost);
    await assert.rejects(w.as(patience).send("personal", email), /won't go out twice/);
    assert.deepEqual(await w.as(patience).send("personal", email), { alreadySent: true });
    assert.equal(sent().length, 1);
  });
  it("a refusal from Lark can be put right and tried again", async () => {
    const email = sending();
    w.lark.faults.push({ match: (_m, p) => p.endsWith("/send"), reply: () => Response.json({ code: 1236018 }, { status: 400 }) });
    await assert.rejects(w.as(patience).send("personal", email), refused("rejected"));
    assert.deepEqual(await w.as(patience).send("personal", { ...email, to: "right@example.org" }), { alreadySent: false });
    assert.equal(sent().length, 1);
  });
  it("nobody can use someone else's send", async () => {
    await w.connect(lucy, LUCY);
    const email = sending();
    await w.as(patience).send("personal", email);
    await assert.rejects(w.as(lucy).send("personal", email), refused("no_access"));
  });
  it("limits how many go out in a short time, on every server at once", async () => {
    for (let i = 0; i < SEND_LIMITS.burst; i++) await w.as(patience).send("personal", sending());
    await assert.rejects(w.as(patience).send("personal", sending()), refused("rate_limited"));
    w.clock.now = new Date(w.clock.now.getTime() + SEND_LIMITS.burstMs + 1000);
    await w.as(patience).send("personal", sending());
  });
  it("replies in the same conversation, quoting the cleaned original", async () => {
    w.lark.addMessage(PATIENCE, { message_id: "a", smtp_message_id: "<orig@example.org>", references: "<first@example.org>", html: `<p>Question?</p><script>alert(1)</script>` });
    await w.as(patience).send("personal", sending({ kind: "reply", sourceMessageId: "a", html: "<p>Answer</p>" }));
    const eml = sent()[0].replace(/\r\n[ \t]+/g, " ");
    assert.match(eml, /^In-Reply-To: <orig@example\.org>/m);
    assert.match(eml, /^References: <first@example\.org> <orig@example\.org>/m);
    assert.match(eml, /Answer[\s\S]*wrote:[\s\S]*Question\?/);
    assert.doesNotMatch(eml, /alert/);
  });
  it("forwards with the original's files and the pictures inside it", async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from("rest")]);
    w.lark.addMessage(PATIENCE, {
      message_id: "a",
      html: `<p>Look <img src="cid:logo"></p>`,
      attachments: [{ id: "f1", filename: "letter.pdf" }, { id: "i1", filename: "logo.png", is_inline: true, cid: "logo" }],
    });
    w.lark.files.set("f1", Buffer.from("%PDF-file"));
    w.lark.files.set("i1", png);
    const { uploads, skipped } = await w.as(patience).copyAttachments("personal", "a");
    assert.deepEqual([uploads.map((u) => u.filename), skipped], [["letter.pdf"], []]);
    await w.as(patience).send("personal", sending({ kind: "forward", sourceMessageId: "a", uploads: uploads.map((u) => u.id) }));
    const eml = sent()[0];
    assert.match(eml, /Forwarded message/);
    assert.ok(eml.includes(Buffer.from("%PDF-file").toString("base64")));
    assert.match(eml, /Content-Disposition: inline/);
    assert.doesNotMatch(eml, /^In-Reply-To/m);
    assert.equal(w.files.map.size, 0, "files are deleted once sent");
  });
});

describe("attachments being sent", () => {
  beforeEach(() => w.connect(patience, PATIENCE));
  it("arrive in pieces and go out whole", async () => {
    const file = Buffer.alloc(PART_BYTES + 1234, 5);
    const u = await startUpload(w.db, patience.userId, { filename: "big.bin", contentType: "", bytes: file.length });
    assert.equal(u.parts, 2);
    await storePart(w.db, w.files, patience.userId, u.id, 0, file.subarray(0, PART_BYTES));
    await assert.rejects(w.as(patience).send("personal", sending({ uploads: [u.id] })), /hasn't finished uploading/);
    await assert.rejects(storePart(w.db, w.files, patience.userId, u.id, 1, Buffer.alloc(5)), refused("invalid"));
    await storePart(w.db, w.files, patience.userId, u.id, 1, file.subarray(PART_BYTES));
    await w.as(patience).send("personal", sending({ uploads: [u.id] }));
    const encoded = /filename=big\.bin\r\n\r\n([\s\S]*?)\r\n--/.exec(w.lark.box(PATIENCE).sent[0])![1];
    assert.ok(Buffer.from(encoded, "base64").equals(file));
  });
  it("can't be used by anyone else", async () => {
    await w.connect(lucy, LUCY);
    const u = await startUpload(w.db, patience.userId, { filename: "a.txt", contentType: "text/plain", bytes: 3 });
    await assert.rejects(storePart(w.db, w.files, lucy.userId, u.id, 0, Buffer.from("abc")), refused("not_found"));
    await storePart(w.db, w.files, patience.userId, u.id, 0, Buffer.from("abc"));
    await assert.rejects(w.as(lucy).send("personal", sending({ uploads: [u.id] })), refused("invalid"));
  });
  it("are limited in size, and cleared after two days", async () => {
    await assert.rejects(startUpload(w.db, patience.userId, { filename: "a.zip", contentType: "", bytes: MAX_TOTAL_BYTES + 1 }), refused("invalid"));
    const u = await startUpload(w.db, patience.userId, { filename: "a.txt", contentType: "text/plain", bytes: 3 });
    await storePart(w.db, w.files, patience.userId, u.id, 0, Buffer.from("abc"));
    assert.equal(await purgeUploads(w.db, w.files, new Date()), 0);
    assert.equal(await purgeUploads(w.db, w.files, new Date(Date.now() + 3 * 86_400_000)), 1);
    assert.equal(w.files.map.size, 0);
  });
});

describe("drafts", () => {
  beforeEach(() => w.connect(patience, PATIENCE));
  it("save to Lark, change in place, reopen, and go when sent", async () => {
    w.lark.addMessage(PATIENCE, { message_id: "a", html: "<p>Question?</p>" });
    const mail = w.as(patience);
    const { draftId } = await mail.saveDraft("personal", write({ kind: "reply", sourceMessageId: "a", to: "ann@example.org, half-typed", html: "<p>Ans</p>" }));
    assert.equal((await mail.saveDraft("personal", write({ kind: "reply", sourceMessageId: "a", html: "<p>Answer</p>", draftId }))).draftId, draftId);
    assert.equal(w.lark.box(PATIENCE).drafts.size, 1);
    const draft = await mail.openDraft("personal", draftId);
    assert.deepEqual([draft.kind, draft.sourceMessageId, draft.includeOriginal, draft.html, draft.to], ["reply", "a", true, "<p>Answer</p>", "ann@example.org"]);
    await mail.send("personal", sending({ kind: "reply", sourceMessageId: "a", html: draft.html, draftId }));
    assert.equal(w.lark.box(PATIENCE).drafts.size, 0);
  });
  it("keeps its files when it is reopened, changed and sent", async () => {
    const mail = w.as(patience);
    const content = Buffer.from("the whole file");
    const u = await startUpload(w.db, patience.userId, { filename: "plan.txt", contentType: "text/plain", bytes: content.length });
    await storePart(w.db, w.files, patience.userId, u.id, 0, content);
    const { draftId } = await mail.saveDraft("personal", write({ uploads: [u.id] }));
    const draft = await mail.openDraft("personal", draftId);
    assert.deepEqual([draft.uploads.map((f) => [f.filename, f.bytes]), draft.notice], [[["plan.txt", content.length]], null]);
    await mail.send("personal", sending({ draftId, uploads: draft.uploads.map((f) => f.id) }));
    const encoded = /filename=plan\.txt[\s\S]*?\r\n\r\n([\s\S]*?)\r\n--/.exec(w.lark.box(PATIENCE).sent[0])![1];
    assert.equal(Buffer.from(encoded, "base64").toString(), content.toString());
  });
  it("keeps the words when the draft was deleted in Lark", async () => {
    const mail = w.as(patience);
    const { draftId } = await mail.saveDraft("personal", write());
    w.lark.box(PATIENCE).drafts.clear();
    const again = await mail.saveDraft("personal", write({ draftId }));
    assert.notEqual(again.draftId, draftId);
    await mail.deleteDraft("personal", again.draftId);
    await mail.deleteDraft("personal", again.draftId);
  });
});

describe("the shared mailbox", () => {
  it("sends as info@ and shows everyone who dealt with it", async () => {
    const id = await shareInfo();
    await setSharedAccess(w.db, patience, { mailboxId: id, userId: lucy.userId, allowed: true });
    w.lark.addMessage(INFO, { message_id: "e1", thread_id: "t1", subject: "PRIVATE SUBJECT", html: "<p>Help</p>" });

    assert.equal((await w.as(lucy).claim(id, "t1", true))!.claimedBy, "Lucy");
    assert.deepEqual((await w.as(patience).list(id, { folder: "INBOX", unread: false })).handlers, { t1: "Lucy" });
    await w.as(lucy).claim(id, "t1", false);
    assert.deepEqual((await w.as(patience).list(id, { folder: "INBOX", unread: false })).handlers, {});

    await w.as(patience).send(id, sending({ kind: "reply", sourceMessageId: "e1" }));
    assert.match(w.lark.box(INFO).sent[0], /^From: ThriveSphere Wellbeing <info@thrivsphere\.org>/m);
    assert.equal(w.lark.box(PATIENCE).sent.length, 0);
    const { handling } = await w.as(lucy).thread(id, { threadId: "t1", messageId: "e1", folder: "INBOX" });
    assert.equal(handling!.claimedBy, "Patience");
    assert.deepEqual(handling!.events.map((e) => `${e.who} ${e.action}`), ["Patience replied", "Lucy stopped handling this", "Lucy is handling this"]);
  });
  it("records what happened but nothing that was written", async () => {
    const id = await shareInfo();
    w.lark.addMessage(INFO, { message_id: "e1", thread_id: "t1", subject: "PRIVATE SUBJECT", text: "PRIVATE WORDS" });
    const mail = w.as(patience);
    await mail.thread(id, { threadId: "t1", messageId: "e1", folder: "INBOX" });
    await mail.saveDraft(id, write({ subject: "PRIVATE DRAFT" }));
    await mail.send(id, sending({ kind: "reply", sourceMessageId: "e1", to: "private.person@example.org", html: "<p>PRIVATE ANSWER</p>" }));
    await mail.modify(id, { ids: ["e1"], threadIds: ["t1"], action: "trash", inboxUnread: 1 });
    assert.deepEqual(w.audits.map((a) => a.detail), ["opened a conversation in a shared mailbox", "replied from a shared mailbox", "moved to Trash 1 message in a shared mailbox"]);
    const s = w.schema;
    for (const table of [s.mailActivity, s.mailSends, s.mailDrafts, s.mailMailboxState, s.mailConnections]) {
      assert.doesNotMatch(JSON.stringify(await w.db.select().from(table)), /PRIVATE|private\.person|u-access|ur-refresh/);
    }
  });
});

describe("staying inside Lark's free plan", () => {
  beforeEach(() => w.connect(patience, PATIENCE));
  it("counts calls by month", async () => {
    const before = (await usageThisMonth(w.db, w.clock.now)).calls;
    const mail = w.as(patience);
    await mail.list("personal", { folder: "INBOX", unread: false });
    await mail.finish();
    assert.equal((await usageThisMonth(w.db, w.clock.now)).calls, before + 1, "an empty folder needs only one");
    assert.equal((await usageThisMonth(w.db, new Date("2027-01-02"))).calls, 0);
  });
  it("asking how things stand costs Lark nothing between checks", async () => {
    w.lark.calls = [];
    for (let i = 0; i < 10; i++) await w.as(patience).status();
    assert.equal(w.lark.calls.length, 0);
    w.clock.now = new Date(w.clock.now.getTime() + 16 * 60_000);
    await Promise.all(Array.from({ length: 5 }, () => w.as(patience).status()));
    assert.equal(w.lark.calls.length, 1);
  });
  it("stops background checks near the limit, but not what people do", async () => {
    await w.db.insert(w.schema.mailApiUsage).values({ month: "2026-12", calls: 9_500 }).onConflictDoUpdate({ target: w.schema.mailApiUsage.month, set: { calls: 9_500 } });
    w.clock.now = new Date(w.clock.now.getTime() + 16 * 60_000);
    w.lark.calls = [];
    await w.as(patience).status();
    assert.equal(w.lark.calls.length, 0);
    await w.as(patience).folders("personal");
  });
  it("new mail shows on the next look", async () => {
    const at = new Date("2026-12-12T10:05:00Z");
    assert.equal(await noteNewMail(w.db, PATIENCE, at), true);
    assert.equal(await noteNewMail(w.db, "stranger@example.org", at), false);
    assert.deepEqual((await w.as(patience).status()).mailboxes, [{ key: "personal", unread: 1, lastEventAt: at.toISOString() }]);
  });
  it("explains the monthly limit, and doesn't hammer Lark", async () => {
    w.lark.calls = [];
    w.lark.faults.push({ match: () => true, reply: () => Response.json({ code: 99991403 }, { status: 429 }) });
    await assert.rejects(w.as(patience).folders("personal"), refused("quota"));
    assert.equal(w.lark.calls.length, 1);
  });
  it("waits and tries again when Lark is busy or drops out", async () => {
    w.lark.faults.push({ match: () => true, reply: () => Response.json({ code: 99991400 }, { status: 400 }) }, { match: () => true, reply: () => Promise.reject(new TypeError("network")) });
    assert.ok((await w.as(patience).folders("personal")).length > 0);
  });
});

describe("signatures", () => {
  it("start as the standard one, and keep what each person chose", async () => {
    await w.connect(patience, PATIENCE);
    const boxes = [{ key: "personal", shared: false, address: PATIENCE, name: "Patience Barning" }];
    const read = async () => (await readSignatures(w.db, patience.userId, boxes)).personal;
    const base = { name: "", position: "", phone: "", html: "", onReplies: true };
    assert.deepEqual(await read(), { ...base, kind: "card", name: "Patience Barning" });

    await saveSignature(w.db, patience.userId, "personal", { ...base, kind: "card", name: " Patience\nB ", position: "Founder", phone: "07700 900123", onReplies: false });
    assert.deepEqual(await read(), { ...base, kind: "card", name: "Patience B", position: "Founder", phone: "07700 900123", onReplies: false });
    assert.match(signatureHtml(await read(), PATIENCE), /07700 900123/);
    await assert.rejects(saveSignature(w.db, patience.userId, "personal", { ...base, kind: "card", phone: "call me" }), /phone number/);

    await saveSignature(w.db, patience.userId, "personal", { ...base, kind: "own", html: 'card:{"name":"x"}' });
    assert.equal((await read()).kind, "own");
    for (const s of [{ ...base, kind: "none" as const }, { ...base, kind: "own" as const, html: "<div><br></div>" }]) {
      await saveSignature(w.db, patience.userId, "personal", s);
      assert.equal((await read()).kind, "none");
      assert.equal(signatureHtml(await read(), PATIENCE), "");
    }
  });
});

describe("looking after shared mailboxes from here", () => {
  const BOOKINGS = "bookings@thrivsphere.org";
  const make = (over: object = {}) => createSharedMailbox(w.ctx, patience, { localPart: " Bookings ", name: "ThriveSphere Bookings", userIds: [patience.userId, lucy.userId], ...over });
  const members = (address: string) => [...w.lark.people.values()].filter((p) => p.member.includes(address)).map((p) => p.address);
  const created = () => w.lark.calls.filter((c) => c.path === "/public_mailboxes" && c.method === "POST").length;

  it("makes the address in Lark with the people chosen, ready to use", async () => {
    await connectBoth();
    const box = await make();
    assert.deepEqual([box.address, box.people.map((p) => p.joined)], [BOOKINGS, ["done", "done"]]);
    assert.deepEqual(members(BOOKINGS), [PATIENCE, LUCY]);
    for (const who of [patience, lucy]) await w.as(who).list(box.id, { folder: "INBOX", unread: false });
  });
  it("adds someone who hasn't connected as soon as they do", async () => {
    await w.connect(patience, PATIENCE);
    const box = await make();
    assert.deepEqual(box.people.find((p) => p.who === "Lucy"), { who: "Lucy", joined: "waiting" });
    assert.deepEqual(members(BOOKINGS), [PATIENCE]);
    await w.connect(lucy, LUCY);
    assert.deepEqual(members(BOOKINGS), [PATIENCE, LUCY]);
  });
  it("asks Lark for nothing when the request is wrong", async () => {
    await connectBoth();
    const client = await w.staff("Client", "client");
    for (const localPart of ["", "a@b", "a b", "a..b", ".a", "a-", "a/../b", "x\r\ny", "é", "a".repeat(80)]) await assert.rejects(make({ localPart }), refused("invalid"), localPart);
    for (const userIds of [[], [client.userId], [patience.userId, randomUUID()]]) await assert.rejects(make({ userIds }), refused("invalid"));
    await assert.rejects(make({ name: " \n " }), refused("invalid"));
    await assert.rejects(make({ localPart: "lucy" }), refused("duplicate"));
    await shareInfo();
    await assert.rejects(make({ localPart: "info" }), refused("duplicate"));
    assert.equal(created(), 0);
  });
  it("says so when Lark already has the address, or the app lacks the permission", async () => {
    await w.connect(patience, PATIENCE);
    await assert.rejects(make({ localPart: "info" }), refused("duplicate"));
    w.lark.mayManage = false;
    await assert.rejects(make(), (err: MailError) => err.code === "not_configured" && err.message.includes("mail:public_mailbox"));
    assert.equal((await w.db.select().from(w.schema.mailSharedMailboxes)).length, 0);
  });
  it("makes it once when Lark's answer is lost", async () => {
    await connectBoth();
    w.lark.faults.push({ match: (m, p) => m === "POST" && p === "/public_mailboxes", reply: () => Promise.reject(new Error("dropped")), after: true });
    assert.equal((await make()).address, BOOKINGS);
    assert.equal(created(), 1);
    // And when it never got there, nothing is kept here.
    w.lark.faults.push({ match: (m, p) => m === "POST" && p === "/public_mailboxes", reply: () => Promise.reject(new Error("dropped")) });
    await assert.rejects(make({ localPart: "hello" }), refused("unavailable"));
    assert.equal((await w.db.select().from(w.schema.mailSharedMailboxes)).length, 1);
  });
  it("offers one already in Lark to a founder who isn't in it, and joins them", async () => {
    w.lark.people.get(PATIENCE)!.member = [];
    await w.connect(patience, PATIENCE);
    assert.deepEqual(await sharedMailboxesToAdd(w.ctx, patience), [INFO]);
    const box = await addSharedMailbox(w.ctx, patience, { address: INFO, name: "ThriveSphere" });
    assert.equal(box.joined, "done");
    assert.ok(members(INFO).includes(PATIENCE));
  });
  it("adds and removes people in Lark as well", async () => {
    await shareInfo();
    assert.equal(await leaveInLark(w.ctx, lucy.userId, [INFO]), "done");
    assert.deepEqual(members(INFO), [PATIENCE]);
    assert.equal(await leaveInLark(w.ctx, lucy.userId, [INFO]), "done");
    assert.equal(await joinInLark(w.ctx, lucy.userId, [INFO]), "done");
    assert.deepEqual(members(INFO), [PATIENCE, LUCY]);
    w.lark.mayManage = false;
    assert.equal(await leaveInLark(w.ctx, lucy.userId, [INFO]), "failed");
  });
  it("takes a leaver off in Lark, and closes everything here even if Lark won't", async () => {
    const id = await shareInfo();
    await setSharedAccess(w.db, patience, { mailboxId: id, userId: lucy.userId, allowed: true });
    await removeMailAccess(w.db, lucy.userId, w.ctx);
    assert.deepEqual(members(INFO), [PATIENCE]);
    w.lark.mayManage = false;
    await removeMailAccess(w.db, patience.userId, w.ctx);
    assert.equal(await findConnection(w.db, patience.userId), null);
    assert.equal((await w.db.select().from(w.schema.mailMailboxAccess)).length, 0);
  });
});

describe("suggesting people written to before", () => {
  const ann = { mail_address: "Ann@Example.org", name: "Ann Lee" };
  const wrote = (box: string, to: { mail_address: string; name?: string }[], at: string, over: object = {}) =>
    w.lark.addMessage(box, { folder_id: "SENT", message_state: 2, label_ids: [], head_from: { mail_address: box }, to, internal_date: String(Date.parse(at)), ...over });
  const people = async (who = patience) => (await w.as(who).people()).people;

  it("finds everyone in Sent, most recent first, and not who only wrote to us", async () => {
    await w.connect(patience, PATIENCE);
    for (let i = 0; i < 25; i++) wrote(PATIENCE, [{ mail_address: `p${i}@example.org` }], "2026-11-01T10:00:00Z");
    wrote(PATIENCE, [ann], "2026-11-05T10:00:00Z", { cc: [{ mail_address: "cc@example.org" }, { mail_address: PATIENCE }], bcc: [{ mail_address: "bcc@example.org" }] });
    w.lark.addMessage(PATIENCE, { head_from: { mail_address: "stranger@example.org" } });
    const list = await people();
    assert.deepEqual(list[0], { address: "ann@example.org", name: "Ann Lee" });
    assert.equal(list.length, 28);
    assert.ok(!list.some((p) => [PATIENCE, "stranger@example.org"].includes(p.address)));
  });
  it("asks Lark once a day, and learns from each email sent here at once", async () => {
    await w.connect(patience, PATIENCE);
    wrote(PATIENCE, [ann], "2026-11-05T10:00:00Z");
    await people();
    w.lark.calls = [];
    await w.as(patience).send("personal", sending({ to: "New Person <new@example.org>", bcc: "quiet@example.org" }));
    w.lark.calls = [];
    assert.deepEqual((await people()).map((p) => p.address).sort(), ["ann@example.org", "new@example.org", "quiet@example.org"]);
    assert.equal(w.lark.calls.length, 0);
    w.clock.now = new Date(w.clock.now.getTime() + 25 * 3_600_000);
    wrote(PATIENCE, [{ mail_address: "fromlark@example.org" }], w.clock.now.toISOString());
    assert.equal((await people())[0].address, "fromlark@example.org");
    assert.ok(w.lark.calls.length <= 2);
  });
  it("shows only people from mailboxes you can open, and stops when access ends", async () => {
    const id = await shareInfo();
    wrote(PATIENCE, [{ mail_address: "private@example.org" }], "2026-11-05T10:00:00Z");
    wrote(INFO, [{ mail_address: "client@example.org" }], "2026-11-05T10:00:00Z");
    assert.deepEqual((await people()).map((p) => p.address).sort(), ["client@example.org", "private@example.org"]);
    assert.deepEqual(await people(lucy), []);
    await setSharedAccess(w.db, patience, { mailboxId: id, userId: lucy.userId, allowed: true });
    assert.deepEqual((await people(lucy)).map((p) => p.address), ["client@example.org"]);
    await setSharedAccess(w.db, patience, { mailboxId: id, userId: lucy.userId, allowed: false });
    assert.deepEqual(await people(lucy), []);
    assert.deepEqual(await people({ ...patience, status: "suspended" }), []);
  });
  it("keeps the list encrypted, and deletes it with the mailbox", async () => {
    const id = await shareInfo();
    for (const box of [PATIENCE, INFO]) wrote(box, [ann], "2026-11-05T10:00:00Z");
    await people();
    const rows = await w.db.select().from(w.schema.mailAddressBooks);
    assert.equal(rows.length, 2);
    assert.ok(!/ann|lee|example/i.test(rows.map((r) => r.contacts).join()));
    await removeSharedMailbox(w.db, id);
    await disconnect(w.ctx, patience.userId);
    assert.equal((await w.db.select().from(w.schema.mailAddressBooks)).length, 0);
  });
  it("forgets someone until they're written to again", async () => {
    await w.connect(patience, PATIENCE);
    wrote(PATIENCE, [ann], "2026-11-05T10:00:00Z");
    await people();
    await w.as(patience).forgetPerson("ann@example.org");
    assert.deepEqual(await people(), []);
    w.clock.now = new Date(w.clock.now.getTime() + 25 * 3_600_000);
    assert.deepEqual(await people(), []);
    await w.as(patience).send("personal", sending({ to: "ann@example.org" }));
    assert.deepEqual(await people(), [{ address: "ann@example.org", name: "Ann Lee" }]);
  });
  it("loses nobody when two people send at once", async () => {
    await Promise.all(["a", "b", "c"].map((n) => remember(w.db, INFO, [{ address: `${n}@example.org`, name: "", at: 1 }])));
    assert.equal((await readBook(w.db, INFO)).contacts.length, 3);
  });
  it("finds every email to, from or copied to someone", async () => {
    await w.connect(patience, PATIENCE);
    wrote(PATIENCE, [ann], "2026-11-05T10:00:00Z", { message_id: "to" });
    wrote(PATIENCE, [{ mail_address: "x@example.org" }], "2026-11-05T10:00:00Z", { message_id: "cc", cc: [ann] });
    w.lark.addMessage(PATIENCE, { message_id: "from", head_from: ann });
    w.lark.addMessage(PATIENCE, { message_id: "other", head_from: { mail_address: "x@example.org" } });
    const r = await w.as(patience).search("personal", { text: "", person: "ann@example.org" });
    assert.deepEqual([r.messages.map((m) => m.id).sort(), r.nextPage], [["cc", "from", "to"], null]);
    await assert.rejects(w.as(patience).search("personal", { text: "", person: "ann@example.org", page: "nonsense" }), refused("invalid"));
  });
});

describe("giving staff their own address", () => {
  const add = (over: object = {}) => addStaffAddress(w.ctx, { name: " Sam  Reed ", email: "Sam@Home.example", localPart: " Sam ", ...over });
  const people = () => [
    { id: "ou_1", name: "Patience", email: "p@home.example", address: PATIENCE },
    { id: "ou_2", name: "Amy", email: "amy@home.example" },
    { id: "ou_3", name: "Zed", email: "z@home.example", address: "Zed@thrivsphere.org", department: "od-team", invited: true },
    { id: "ou_4", name: "Gone", email: "g@home.example", address: "gone@thrivsphere.org", left: true },
    { id: "ou_5", name: "Bea", email: "b@home.example" },
  ];
  const wrote = () => w.lark.calls.filter((c) => c.method !== "GET").length;

  it("lists everyone, in every department, without leavers", async () => {
    w.lark.staff = people();
    assert.deepEqual(await staffAddresses(w.ctx), [
      { id: "ou_2", name: "Amy", address: null, joined: true },
      { id: "ou_5", name: "Bea", address: null, joined: true },
      { id: "ou_1", name: "Patience", address: PATIENCE, joined: true },
      { id: "ou_3", name: "Zed", address: "zed@thrivsphere.org", joined: false },
    ]);
  });
  it("adds someone new, once even if Lark's answer is lost", async () => {
    w.lark.staff = people();
    w.lark.faults.push({ match: (m, p) => m === "POST" && p === "/users", reply: () => Promise.reject(new Error("dropped")), after: true });
    assert.deepEqual(await add(), { address: "sam@thrivsphere.org", name: "Sam Reed", email: "sam@home.example" });
    assert.equal(w.lark.staff.filter((s) => s.address === "sam@thrivsphere.org").length, 1);
    await assert.rejects(add({ localPart: "sam2" }), refused("duplicate"));
    await assert.rejects(add({ email: "other@home.example" }), refused("duplicate"));
  });
  it("asks Lark for nothing when the request is wrong or the address is taken here", async () => {
    await shareInfo();
    w.lark.calls = [];
    for (const localPart of ["", "a@b", "a b", "a/../b", "x\r\ny"]) await assert.rejects(add({ localPart }), refused("invalid"));
    for (const email of ["", "nope", "a@b.co\r\nBcc: x@y.z", "sam@thrivsphere.org"]) await assert.rejects(add({ email }), refused("invalid"));
    await assert.rejects(add({ name: " " }), refused("invalid"));
    for (const localPart of ["info", "patience"]) await assert.rejects(add({ localPart }), refused("duplicate"));
    assert.equal(w.lark.calls.length, 0);
  });
  it("gives an address to someone without one, and never changes one", async () => {
    w.lark.staff = people();
    assert.deepEqual(await giveStaffAddress(w.ctx, { personId: "ou_2", localPart: "amy" }), { address: "amy@thrivsphere.org", name: "Amy" });
    const before = wrote();
    await assert.rejects(giveStaffAddress(w.ctx, { personId: "ou_1", localPart: "boss" }), refused("duplicate"));
    await assert.rejects(giveStaffAddress(w.ctx, { personId: "ou_4", localPart: "back" }), refused("not_found"));
    await assert.rejects(giveStaffAddress(w.ctx, { personId: "../public", localPart: "x" }), refused("not_found"));
    assert.equal(wrote(), before);
    assert.equal(w.lark.staff[0].address, PATIENCE);
  });
  it("stops when Lark hides who already has an address", async () => {
    w.lark.staff = people();
    w.lark.maySeeStaffDetails = false;
    const hidden = (err: MailError) => err.code === "not_configured" && err.message.includes("contact:user.employee:readonly");
    await assert.rejects(staffAddresses(w.ctx), hidden);
    await assert.rejects(giveStaffAddress(w.ctx, { personId: "ou_1", localPart: "boss" }), hidden);
    assert.equal(wrote(), 0);
    assert.equal(w.lark.staff[0].address, PATIENCE);
  });
  it("names the permissions when the app doesn't have them", async () => {
    w.lark.mayManageStaff = false;
    for (const ask of [staffAddresses(w.ctx), add()]) await assert.rejects(ask, (err: MailError) => err.code === "not_configured" && /contact:contact, contact:user\.base:readonly, contact:user\.employee:readonly/.test(err.message));
  });
  it("is the founder's alone", () => {
    assert.ok(can(patience, "mail:manage"));
    for (const role of ["practitioner", "admin", "client"] as const) assert.ok(!can({ ...patience, role }, "mail:manage"), role);
  });
});
