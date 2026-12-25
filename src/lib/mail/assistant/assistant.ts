import { and, gte, like, sql } from "drizzle-orm";
import type { z } from "zod";
import { aiUsage } from "@/db/schema";
import { costMicroUsd } from "@/lib/ai/cost";
import { hideStrangeAddresses } from "@/lib/ai-team/addresses";
import { can, type Actor } from "@/lib/authz";
import { MailError } from "../errors";
import { PERSONAL } from "../mailboxes";
import { escapeHtml } from "../sanitize";
import type { MailService } from "../service";
import type { Db } from "../token-manager";
import type { Ask, Question } from "./ask";
import { ASSISTANT } from "./config";
import { REPLY_SYSTEM, SUMMARY_SYSTEM, mayBeAtRisk, notAsked, replyShape, summaryShape } from "./rules";
import type { DraftedReply, InboxSummary, SummaryItem } from "./types";

/**
 * The email assistant: a summary of the inbox, and a draft of a reply.
 *
 * It reads one mailbox, the signed-in person's own, and only when they press a button. It has
 * nothing to act with: no way to send, delete, move or file. A draft opens in the ordinary editor
 * and goes out only when the person presses Send. Nothing it reads or writes is stored here; the
 * ledger keeps the cost. Names are sent to the model, but not anybody's address, and no files.
 */
type Deps = { db: Db; mail: Pick<MailService, "newest" | "thread">; ask: Ask; now?: () => Date };

const FEATURES = { summary: "mail-summary", reply: "mail-reply" } as const;
const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most)}\n[The rest of this email is not shown to you.]` : text);

export class MailAssistant {
  constructor(
    private readonly deps: Deps,
    private readonly actor: Actor
  ) {}

  private check(key: string) {
    if (!can(this.actor, "mail:assistant") || key !== PERSONAL) throw new MailError("no_access", "The email assistant works only on your own mailbox.");
  }

  private async spent(now: Date): Promise<number> {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const [row] = await this.deps.db
      .select({ micro: sql<string>`coalesce(sum(${aiUsage.costMicroUsd}), 0)::bigint` })
      .from(aiUsage)
      .where(and(like(aiUsage.feature, "mail-%"), gte(aiUsage.createdAt, start)));
    return Number(row?.micro ?? 0) / 1_000_000;
  }

  private async run<S extends z.ZodType>(what: keyof typeof FEATURES, q: Question<S>): Promise<z.output<S>> {
    const now = (this.deps.now ?? (() => new Date()))();
    if ((await this.spent(now)) >= ASSISTANT.monthlyUsd) throw new MailError("quota", `The email assistant has reached its limit for this month ($${ASSISTANT.monthlyUsd}). It is available again on the 1st. Your email works as usual.`);
    const started = Date.now();
    const answer = await this.deps.ask(q);
    const u = answer.usage ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    // Never the words. If this fails the limit can't be kept, so nothing more is done.
    await this.deps.db.insert(aiUsage).values({
      feature: FEATURES[what],
      provider: "anthropic",
      model: ASSISTANT.model,
      actorId: this.actor.userId,
      inputTokens: u.input,
      outputTokens: u.output,
      cacheReadTokens: u.cacheRead,
      cacheWriteTokens: u.cacheWrite,
      costMicroUsd: costMicroUsd(ASSISTANT.model, u),
      outcome: answer.outcome,
      requestId: answer.requestId,
      durationMs: Date.now() - started,
      createdAt: now,
    });
    if (answer.outcome === "ok") return answer.output;
    throw new MailError("unavailable", answer.outcome === "refused" ? "The assistant declined to read this. Please read it yourself." : "The assistant didn't answer. Please try again in a moment.");
  }

  /** The newest emails in the inbox, a conversation at a time. If the assistant fails, the list still comes. */
  async summary(key: string): Promise<InboxSummary> {
    this.check(key);
    const { messages, more } = await this.deps.mail.newest(key);
    const threads = new Map<string, typeof messages>();
    for (const m of messages) threads.set(m.threadId, [...(threads.get(m.threadId) ?? []), m]);
    const all = [...threads.values()].map((list) => {
      const newestFirst = [...list].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
      const latest = newestFirst[0];
      const words = newestFirst.map((m) => `${m.subject}\n${m.text}\n${m.hidden}`).join("\n");
      const item: SummaryItem = {
        threadId: latest.threadId,
        messageId: latest.id,
        from: latest.from?.name || latest.from?.address || "Unknown sender",
        subject: latest.subject,
        date: latest.date,
        unread: list.some((m) => m.unread),
        emails: list.length,
        kind: mayBeAtRisk(words) ? "yourself" : "missed",
        summary: "",
        text: "",
        shortened: false,
      };
      return { item, newestFirst };
    });
    const forReading = (c: (typeof all)[number]) => c.newestFirst.map((m) => m.text.trim()).join("\n\n———\n\n").slice(0, 50_000);

    // What may be about somebody at risk is kept from the assistant altogether.
    const given = all.filter((c) => c.item.kind === "missed");
    let problem: string | null = null;
    if (given.length > 0) {
      try {
        const { conversations } = await this.run("summary", {
          system: SUMMARY_SYSTEM,
          effort: "low",
          shape: summaryShape,
          emails: given.map((c, i) => ({
            number: i + 1,
            subject: c.item.subject,
            emails: c.newestFirst.map((m) => ({ from: m.from?.name || "a sender with no name shown", date: m.date, hasAttachment: m.hasAttachments, words: cut(m.text, ASSISTANT.perEmail) })),
          })),
          request: `Today is ${(this.deps.now ?? (() => new Date()))().toISOString().slice(0, 10)}. Summarise each of the ${given.length} conversations.`,
        });
        for (const s of conversations) {
          const c = given[s.number - 1];
          if (!c || c.item.kind !== "missed") continue;
          if (s.readYourself) c.item.kind = "yourself";
          else if (s.summary.trim()) {
            c.item.kind = s.needsReply ? "reply" : "information";
            c.item.summary = hideStrangeAddresses(s.summary.trim()).slice(0, 600);
            c.item.shortened = c.newestFirst.some((m) => m.text.length > ASSISTANT.perEmail);
          }
        }
      } catch (err) {
        if (!(err instanceof MailError)) throw err;
        problem = err.message;
      }
    }
    for (const c of all) if (c.item.kind === "yourself") c.item.text = forReading(c);
    return { items: all.map((c) => c.item), more, problem };
  }

  /** A reply saying what the person asked for. It is put in the editor; sending it is theirs to do. */
  async reply(key: string, q: { threadId: string; messageId: string; folder: string; instruction: string }): Promise<DraftedReply> {
    this.check(key);
    const { messages } = await this.deps.mail.thread(key, q);
    const at = messages.findIndex((m) => m.id === q.messageId);
    const upTo = messages.slice(0, at + 1).filter((m) => m.state !== "draft");
    if (at < 0 || upTo.length === 0) throw new MailError("not_found", "That email could not be found.");
    const yourself = () => new MailError("rejected", "This conversation may be about someone who needs help. Please read it and write this reply yourself.");
    if (upTo.some((m) => m.state === "received" && mayBeAtRisk(`${m.subject}\n${m.text}`))) throw yourself();

    let room: number = ASSISTANT.perConversation;
    const emails = [...upTo].reverse().flatMap((m) => {
      if (m.partial || room <= 0) return [];
      const words = cut(m.text, Math.min(room, ASSISTANT.perEmail * 2));
      room -= words.length;
      return [{ from: m.state === "sent" ? "the owner of ThriveSphere" : m.from?.name || "a sender with no name shown", date: m.date, words }];
    });
    const out = await this.run("reply", {
      system: REPLY_SYSTEM,
      effort: "medium",
      shape: replyShape,
      emails: { subject: upTo[upTo.length - 1].subject, newestFirst: emails },
      request: `Draft a reply to the newest email. The owner wants to say:\n${q.instruction}`,
    });
    if (out.readYourself) throw yourself();
    const reply = out.reply.trim();
    if (!reply) throw new MailError("unavailable", "The assistant didn't write a reply. Please try again.");
    const extra = notAsked(reply, q.instruction);
    if (extra) throw new MailError("rejected", `The draft held ${extra} that you didn't ask for, so it hasn't been used. If it belongs in the reply, put it in what you want to say.`);

    const notes = out.toCheck.map((n) => hideStrangeAddresses(n.trim()).slice(0, 200)).filter(Boolean).slice(0, 6);
    if (emails.length < upTo.length) notes.push("the oldest emails in this conversation were not read");
    return {
      html: reply.split(/\n{2,}/).map((p) => `<p>${escapeHtml(p.trim()).replace(/\n/g, "<br>")}</p>`).join("<p><br></p>"),
      notice: `Drafted by the assistant. Read it before you send it.${notes.length ? ` To check: ${notes.join("; ")}.` : ""}`,
    };
  }
}
