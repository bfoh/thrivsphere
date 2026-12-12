import MailComposer from "nodemailer/lib/mail-composer";
import { z } from "zod";
import { MailError } from "./errors";
import { MAX_FILES } from "./files";
import { MAX_RECIPIENTS, formatPerson, hasControl, isAddress, parseRecipients, type Person } from "./recipients";
import { cleanComposedHtml, escapeHtml, htmlToText } from "./sanitize";

/** Checking what someone wrote, and turning it into a standard email (RFC 5322). */

const id = z.string().min(1).max(300);

export const composeSchema = z.object({
  kind: z.enum(["new", "reply", "reply_all", "forward"]),
  sourceMessageId: id.nullish(),
  includeOriginal: z.boolean().default(true),
  to: z.string().max(40_000).default(""),
  cc: z.string().max(40_000).default(""),
  bcc: z.string().max(40_000).default(""),
  subject: z.string().max(2_000).default(""),
  html: z.string().max(500_000).default(""),
  uploads: z.array(z.uuid()).max(MAX_FILES).default([]),
  draftId: id.nullish(),
});
export type ComposeInput = z.infer<typeof composeSchema>;

export const sendSchema = composeSchema.extend({
  /** Made once when the composer opens. Pressing Send twice sends the same one. */
  sendId: z.uuid(),
});

export type Checked = { to: Person[]; cc: Person[]; bcc: Person[]; subject: string; html: string };

/** Drafts may be half-finished: bad addresses are left out of them, and refused when sending. */
export function checkCompose(input: ComposeInput, sending: boolean): Checked {
  const fields = { to: parseRecipients(input.to), cc: parseRecipients(input.cc), bcc: parseRecipients(input.bcc) };
  const invalid = [...fields.to.invalid, ...fields.cc.invalid, ...fields.bcc.invalid];
  if (sending && invalid.length > 0) throw new MailError("invalid", `Check this address: ${invalid[0].slice(0, 100)}`);
  // One person gets one copy, in the first place they're named.
  const seen = new Set<string>();
  const once = (list: Person[]) => list.filter((p) => !seen.has(p.address) && seen.add(p.address));
  const [to, cc, bcc] = [once(fields.to.people), once(fields.cc.people), once(fields.bcc.people)];
  if (sending && to.length + cc.length + bcc.length === 0) throw new MailError("invalid", "Add at least one person to send to.");
  if (to.length + cc.length + bcc.length > MAX_RECIPIENTS) throw new MailError("invalid", `An email can go to up to ${MAX_RECIPIENTS} people.`);

  if (hasControl(input.subject)) throw new MailError("invalid", "The subject has characters that aren't allowed. Please type it again.");
  const subject = input.subject.trim();
  if (subject.length > 500) throw new MailError("invalid", "The subject is too long.");
  return { to, cc, bcc, subject, html: cleanComposedHtml(input.html) };
}

// ── The original, quoted ─────────────────────────────────────────────────────

export type QuotedMessage = { from: Person | null; to: Person[]; cc: Person[]; subject: string; date: Date | null; html: string };

const LONDON = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" });

/** `original.html` must already be cleaned. */
export function quoteHtml(kind: "reply" | "reply_all" | "forward", original: QuotedMessage): string {
  const who = original.from ? escapeHtml(formatPerson(original.from)) : "someone";
  const when = original.date ? LONDON.format(original.date) : "";
  if (kind === "forward") {
    const lines = [
      `From: ${who}`,
      when && `Date: ${when}`,
      `Subject: ${escapeHtml(original.subject)}`,
      original.to.length > 0 && `To: ${escapeHtml(original.to.map(formatPerson).join(", "))}`,
      original.cc.length > 0 && `Cc: ${escapeHtml(original.cc.map(formatPerson).join(", "))}`,
    ].filter(Boolean);
    return `<br><div>---------- Forwarded message ----------<br>${lines.join("<br>")}</div><br><div>${original.html}</div>`;
  }
  return `<br><div>${when ? `On ${when}, ` : ""}${who} wrote:</div><blockquote style="margin:0 0 0 8px;padding-left:12px;border-left:2px solid #d3cdc2">${original.html}</blockquote>`;
}

// ── The message itself ───────────────────────────────────────────────────────

const MESSAGE_ID = /^<?([^\s<>]+@[^\s<>]+)>?$/;

/** The ids a reply carries, so every mail app shows it in the same conversation. */
export function threadHeaders(original: { smtpId?: string | null; references?: string | null }): { inReplyTo?: string; references?: string[] } {
  const own = MESSAGE_ID.exec((original.smtpId ?? "").trim())?.[1];
  if (!own) return {};
  const before = (original.references ?? "")
    .split(/[\s,]+/)
    .map((r) => MESSAGE_ID.exec(r)?.[1])
    .filter((r): r is string => !!r && r !== own);
  // The first and the latest matter most; very long chains are trimmed in between.
  const chain = before.length > 20 ? [before[0], ...before.slice(-19)] : before;
  return { inReplyTo: `<${own}>`, references: [...new Set([...chain, own])].map((r) => `<${r}>`) };
}

export type OutgoingFile = { filename: string; contentType: string; content: Buffer; cid?: string };

export type Outgoing = {
  from: Person;
  to: Person[];
  cc: Person[];
  bcc: Person[];
  subject: string;
  html: string;
  messageId?: string;
  inReplyTo?: string;
  references?: string[];
  files: OutgoingFile[];
  date?: Date;
};

const CONTENT_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/i;
export const safeContentType = (v: string) => (CONTENT_TYPE.test(v) ? v.toLowerCase() : "application/octet-stream");

export async function buildEmail(m: Outgoing): Promise<Buffer> {
  for (const p of [m.from, ...m.to, ...m.cc, ...m.bcc]) {
    if (!isAddress(p.address) || hasControl(p.name)) throw new MailError("invalid", "One of the addresses isn't valid.");
  }
  if (hasControl(m.subject)) throw new MailError("invalid", "The subject has characters that aren't allowed. Please type it again.");
  const list = (people: Person[]) => people.map((p) => ({ name: p.name, address: p.address }));
  const mail = new MailComposer({
    from: { name: m.from.name, address: m.from.address },
    to: list(m.to),
    cc: list(m.cc),
    bcc: list(m.bcc),
    subject: m.subject,
    html: `<html><body>${m.html || "<p><br></p>"}</body></html>`,
    text: htmlToText(m.html),
    messageId: m.messageId,
    inReplyTo: m.inReplyTo,
    references: m.references,
    date: m.date,
    attachments: m.files.map((f) => ({
      filename: f.filename,
      content: f.content,
      contentType: safeContentType(f.contentType),
      ...(f.cid ? { cid: f.cid, contentDisposition: "inline" as const } : {}),
    })),
    // It may only use what we hand it: no reading files or web addresses.
    disableFileAccess: true,
    disableUrlAccess: true,
    newline: "\r\n",
  }).compile();
  // Lark reads the Bcc line to know who to deliver to, and removes it itself.
  (mail as unknown as { keepBcc: boolean }).keepBcc = true;
  return mail.build();
}

/** Lark takes the finished email as base64url. */
export const MAX_EMAIL_BYTES = 37_500_000;
export function encodeEmail(eml: Buffer): string {
  if (eml.length > MAX_EMAIL_BYTES) throw new MailError("invalid", "This email is too large to send. Remove an attachment and try again.");
  // With its padding, which strict decoders expect.
  return eml.toString("base64").replace(/\+/g, "-").replace(/\//g, "_");
}
