import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildEmail, checkCompose, composeSchema, encodeEmail, quoteHtml, safeContentType, threadHeaders } from "./compose";
import { checkUpload, isRisky, previewType, safeFilename } from "./files";
import { forwardSubject, parseRecipients, replyRecipients, replySubject, type Person } from "./recipients";

const p = (address: string, name = ""): Person => ({ address, name });
const input = (over: Record<string, unknown> = {}) => composeSchema.parse({ kind: "new", to: "a@example.org", subject: "Hi", html: "<p>Hello</p>", ...over });
const email = async (over: Partial<Parameters<typeof buildEmail>[0]> = {}) =>
  (await buildEmail({ from: p("info@thrivsphere.org", "ThriveSphere"), to: [p("a@example.org")], cc: [], bcc: [], subject: "Hi", html: "<p>Hello</p>", files: [], ...over })).toString("utf8");
const headersOf = (eml: string) => eml.slice(0, eml.indexOf("\r\n\r\n")).replace(/\r\n[ \t]+/g, " ").split("\r\n");

describe("recipients", () => {
  it("reads names, commas, semicolons and lines", () => {
    const r = parseRecipients(`Ann Lee <Ann@Example.org>, "Lee, Bob" <bob@example.org>; c@example.org\nc@example.org, nope, x@y`);
    assert.deepEqual(r.people, [p("ann@example.org", "Ann Lee"), p("bob@example.org", "Lee, Bob"), p("c@example.org")]);
    assert.deepEqual(r.invalid, ["nope", "x@y"]);
  });
  it("refuses a bad address when sending, and lets a draft keep going", () => {
    assert.throws(() => checkCompose(input({ to: "a@example.org, oops" }), true), /Check this address: oops/);
    assert.equal(checkCompose(input({ to: "a@example.org, oops" }), false).to.length, 1);
    assert.throws(() => checkCompose(input({ to: "" }), true), /at least one person/);
  });
  it("sends one copy to someone named twice", () => {
    const r = checkCompose(input({ to: "a@example.org", cc: "A@example.org, b@example.org", bcc: "b@example.org" }), true);
    assert.deepEqual([r.to.length, r.cc.length, r.bcc.length], [1, 1, 0]);
  });
});

describe("replying", () => {
  const original = { from: p("ann@example.org", "Ann"), replyTo: [] as Person[], to: [p("info@thrivsphere.org"), p("bob@example.org")], cc: [p("cat@example.org"), p("ann@example.org")] };
  it("answers the sender, or the address they asked for", () => {
    assert.deepEqual(replyRecipients(original, ["info@thrivsphere.org"], false), { to: [original.from], cc: [] });
    assert.deepEqual(replyRecipients({ ...original, replyTo: [p("desk@example.org")] }, [], false).to, [p("desk@example.org")]);
  });
  it("reply all leaves us out and repeats nobody", () => {
    const r = replyRecipients(original, ["INFO@thrivsphere.org"], true);
    assert.deepEqual([r.to.map((x) => x.address), r.cc.map((x) => x.address)], [["ann@example.org"], ["bob@example.org", "cat@example.org"]]);
  });
  it("following up our own email goes to the same people", () => {
    assert.deepEqual(replyRecipients({ from: p("info@thrivsphere.org"), replyTo: [], to: [p("ann@example.org")], cc: [] }, ["info@thrivsphere.org"], false).to, [p("ann@example.org")]);
  });
  it("adds Re and Fwd once", () => {
    assert.equal(replySubject("Hello"), "Re: Hello");
    assert.equal(replySubject("RE: Hello"), "RE: Hello");
    assert.equal(forwardSubject("Fw: Hello"), "Fw: Hello");
  });
  it("keeps the conversation together", () => {
    const h = threadHeaders({ smtpId: "<b@x.org>", references: "<a@x.org> <b@x.org>" });
    assert.deepEqual(h, { inReplyTo: "<b@x.org>", references: ["<a@x.org>", "<b@x.org>"] });
    assert.deepEqual(threadHeaders({ smtpId: "x\r\nBcc: evil@x.org" }), {});
  });
  it("quotes without letting names become HTML", () => {
    const html = quoteHtml("reply", { from: p("a@x.org", "<img src=x onerror=1>"), to: [], cc: [], subject: "", date: new Date("2026-12-01T09:00:00Z"), html: "<p>old</p>" });
    assert.doesNotMatch(html, /<img/);
    assert.match(html, /On 1 Dec 2026, 09:00, /);
  });
});

describe("the email itself", () => {
  it("has the headers a standard email needs, with Bcc for Lark", async () => {
    const h = headersOf(await email({ bcc: [p("hidden@example.org")], messageId: "<id1@thrivsphere.org>", inReplyTo: "<b@x.org>", references: ["<a@x.org>", "<b@x.org>"] }));
    for (const line of ["From: ThriveSphere <info@thrivsphere.org>", "To: a@example.org", "Bcc: hidden@example.org", "Message-ID: <id1@thrivsphere.org>", "In-Reply-To: <b@x.org>", "References: <a@x.org> <b@x.org>", "MIME-Version: 1.0"]) assert.ok(h.includes(line), `${line}\n${h.join("\n")}`);
  });
  it("carries both plain text and HTML", async () => {
    const eml = await email({ html: "<p>Hello <b>you</b></p>" });
    assert.match(eml, /multipart\/alternative/);
    assert.match(eml, /text\/plain; charset=utf-8[\s\S]*Hello you/);
    assert.match(eml, /text\/html; charset=utf-8[\s\S]*<b>you<\/b>/);
  });
  it("encodes other alphabets in subjects and file names", async () => {
    const eml = await email({ subject: "Grüße 你好", files: [{ filename: "résumé 你.pdf", contentType: "application/pdf", content: Buffer.from("%PDF") }] });
    assert.doesNotMatch(eml.slice(0, eml.indexOf("\r\n\r\n")), /[^\x00-\x7f]/);
    assert.match(eml, /Subject: =\?UTF-8\?/);
    assert.match(eml, /filename\*0\*=utf-8''r%C3%A9sum%C3%A9/i);
    assert.match(eml, /JVBERg==/);
  });
  it("can't have headers slipped into it", async () => {
    for (const bad of ["Hi\r\nBcc: evil@example.org", "Hi\nX: y", "Hi x", "Hi\u0000"]) {
      assert.throws(() => checkCompose(input({ subject: bad }), true), /subject/);
      await assert.rejects(email({ subject: bad }), /subject/);
    }
    await assert.rejects(email({ to: [p("a@example.org\r\nBcc: evil@example.org")] }));
    await assert.rejects(email({ from: p("info@thrivsphere.org", "X\r\nBcc: evil@example.org") }));
    const eml = await email({ files: [{ filename: 'a"\r\nBcc: evil@example.org\r\n.txt', contentType: "text/plain\r\nX: y", content: Buffer.from("x") }] });
    assert.doesNotMatch(eml, /\r\nBcc:|\r\nX: y/);
    assert.equal(parseRecipients("a@example.org\r\nBcc: evil@example.org").invalid.length, 1);
  });
  it("keeps a picture inside the text", async () => {
    const eml = await email({ html: '<p><img src="cid:q0"></p>', files: [{ filename: "a.png", contentType: "image/png", content: Buffer.from("png"), cid: "q0" }] });
    assert.match(eml, /Content-ID?: <q0>/i);
    assert.match(eml, /Content-Disposition: inline/);
  });
  it("is encoded the way Lark asks", () => {
    assert.equal(encodeEmail(Buffer.from([0xfb, 0xff, 0xfe, 0x01])), "-__-AQ==");
    assert.throws(() => encodeEmail(Buffer.alloc(37_500_001)), /too large/);
  });
});

describe("files", () => {
  it("refuses programs and oversized files", () => {
    const none = { bytes: 0, count: 0 };
    assert.equal(checkUpload({ name: "notes.pdf", size: 10 }, none), null);
    assert.match(checkUpload({ name: "run.EXE", size: 10 }, none)!, /can't be emailed/);
    assert.match(checkUpload({ name: "a.pdf", size: 20_000_000 }, { bytes: 6_000_000, count: 1 })!, /25 MB/);
    assert.match(checkUpload({ name: "a.pdf", size: 0 }, none)!, /empty/);
  });
  it("only previews harmless types, by the real ending", () => {
    assert.equal(previewType("a.PDF"), "application/pdf");
    for (const name of ["a.html", "a.svg", "a.pdf.exe", "a.xml", "a"]) assert.equal(previewType(name), null);
    assert.ok(isRisky("invoice.pdf.exe"));
    assert.ok(isRisky("page.HTML"));
  });
  it("makes names safe", () => {
    assert.equal(safeFilename("../../etc/passwd"), "_.._etc_passwd");
    assert.equal(safeFilename("invoice‮fdp.exe"), "invoicefdp.exe");
    assert.equal(safeFilename("a\r\nb.txt"), "ab.txt");
    assert.equal(safeFilename(""), "attachment");
  });
  it("accepts only real content types", () => {
    assert.equal(safeContentType("Application/PDF"), "application/pdf");
    assert.equal(safeContentType("text/html; charset=x"), "application/octet-stream");
  });
});
