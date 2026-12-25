import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { aiMediaFiles, aiMediaPosts, aiReports, aiTaskContent, aiTasks, blogPostVersions, blogPosts } from "@/db/schema";
import { personalDataFound } from "@/lib/ai/personal-data";
import { hostOf, isTrustedHost, reviewProblems, type BlogContent } from "@/lib/blog-rules";
import { TRIAL } from "./config";
import type { Db } from "./context";
import { Mp4Error, formatProblems, readMp4 } from "./media/mp4";
import { captionProblems } from "./media/captions";
import { scriptHash, scriptProblems } from "./media/script";
import type { FileStore } from "./media/store";
import { scriptFacts } from "./media/write";
import { isKeptReport, reportCheckedLine, type KeptReport } from "./reports";
import { isKeptScripts, keptScripts, type KeptScript, type KeptScripts } from "./results-kept";
import { approvedKit } from "./tools/brand-kit";
import { totalsHanded } from "./tools/business-totals";
import { draftText } from "./tools/file-blog-draft";
import { isPublicPage, pagesRead } from "./tools/public-pages";

/**
 * Checking a result. An AI employee saying it has finished proves nothing, so when a task ends
 * the system looks for what was filed and checks it again, from the stored record. A task is
 * `done` only when this finds what it should; otherwise it is `not_confirmed`.
 */

/**
 * What a filed result is, read from the reference a tool recorded: `table:id`. A test run files
 * nothing: its reference names the run's own task, where what it would have filed is kept.
 */
export function resultOf(ref: string | null): { kind: "blog_draft" | "report" | "video" | "script" | "trial"; id: string } | null {
  const [table, id] = (ref ?? "").split(":");
  if (!/^[0-9a-f-]{36}$/i.test(id ?? "")) return null;
  if (table === "blog_posts") return { kind: "blog_draft", id: id! };
  if (table === "ai_reports") return { kind: "report", id: id! };
  if (table === "ai_media_files") return { kind: "video", id: id! };
  if (table === "ai_media_posts") return { kind: "script", id: id! };
  return table === TRIAL.ref ? { kind: "trial", id: id! } : null;
}

/** What a test run would have filed, as it was kept with the run: a blog draft, a report or video scripts. Null when it kept nothing readable. */
export async function trialContent(db: Db, taskId: string): Promise<BlogContent | KeptReport | KeptScripts | null> {
  const videoScripts = await keptScripts(db, taskId);
  if (videoScripts.length) return { videoScripts };
  const [kept] = await db
    .select({ body: aiTaskContent.body })
    .from(aiTaskContent)
    .where(and(eq(aiTaskContent.taskId, taskId), eq(aiTaskContent.kind, TRIAL.content)))
    .orderBy(desc(aiTaskContent.createdAt))
    .limit(1);
  try {
    const content = kept ? (JSON.parse(kept.body) as BlogContent | KeptReport | null) : null;
    if (isKeptReport(content)) return content;
    return content && typeof (content as BlogContent).body === "string" && Array.isArray((content as BlogContent).sources) ? (content as BlogContent) : null;
  } catch {
    return null;
  }
}

/** The checks every filed draft is put through again, from the stored record. Null when one fails. */
function checkedLine(content: BlogContent, lead: string): string | null {
  if (reviewProblems(content).length) return null;
  const trusted = content.sources.every((s) => {
    const host = s.url ? hostOf(s.url) : null;
    return host !== null && isTrustedHost(host);
  });
  if (!content.sources.length || !trusted) return null;
  if (personalDataFound(draftText(content))) return null;
  const n = content.sources.length;
  return `${lead} · it passed the blog checks · ${n} ${n === 1 ? "source" : "sources"}, all on the trusted list · no personal details found`;
}

/** A stored version as the blog's own rules read it. (The blog's helper for this lives in a server-only file.) */
const contentOf = (v: typeof blogPostVersions.$inferSelect): BlogContent => ({
  title: v.title,
  category: v.category,
  excerpt: v.excerpt,
  metaDescription: v.metaDescription,
  body: v.body,
  sources: v.sources ?? [],
  coverImage: v.coverImage,
  coverAlt: v.coverAlt,
});

/** What a task read and was handed, which a report is checked against. */
const keptWith = async (db: Db, taskId: string) => {
  const [pages, figures] = await Promise.all([pagesRead(db, taskId), totalsHanded(db, taskId)]);
  return { pages, figures };
};

/** How the line under a checked report begins. */
const REPORT_LEAD = {
  findings: { filed: "A findings report was filed", trial: "Nothing was filed: the findings were checked and kept with this task" },
  summary: { filed: "A summary was filed", trial: "Nothing was filed: the summary was checked and kept with this task" },
} as const;

/**
 * A video that was handed in, checked again from what is stored: the record belongs to the task
 * that says it made it, the file is in storage and is byte for byte the one that was recorded,
 * it still reads as the one format, and it is as long as the voice that was approved.
 */
async function videoCheckedLine(db: Db, store: FileStore | undefined, ref: string, id: string): Promise<string | null> {
  if (!store) return null;
  const [row] = await db
    .select({ file: aiMediaFiles, filedAs: aiTasks.resultRef, dryRun: aiTasks.dryRun, videoTaskId: aiMediaPosts.videoTaskId, narration: aiMediaPosts.narration })
    .from(aiMediaFiles)
    .innerJoin(aiTasks, eq(aiTasks.id, aiMediaFiles.taskId))
    .innerJoin(aiMediaPosts, eq(aiMediaPosts.id, aiMediaFiles.postId))
    .where(eq(aiMediaFiles.id, id))
    .limit(1);
  if (!row || row.filedAs !== ref || row.dryRun || row.videoTaskId !== row.file.taskId || !row.narration) return null;
  const bytes = await store.get(row.file.blobPath);
  if (!bytes || bytes.length !== row.file.bytes || createHash("sha256").update(bytes).digest("hex") !== row.file.sha256) return null;
  try {
    if (formatProblems(readMp4(bytes), { shape: "9x16", seconds: row.narration.timings.seconds }).length) return null;
  } catch (err) {
    if (err instanceof Mp4Error) return null;
    throw err;
  }
  const seconds = (row.file.millis / 1000).toFixed(1);
  return `A video was handed in · ${row.file.width} by ${row.file.height}, ${seconds} seconds, the format every platform takes · as long as the approved voice · the stored file matches its record`;
}

/** Scripts put through every check again, from what is stored: the script's rules and those of the words to post with it. Null when one fails. */
async function scriptsCheckedLine(db: Db, scripts: KeptScript[], lead: (n: number) => string): Promise<string | null> {
  if (!scripts.length) return null;
  const [facts, kit] = await Promise.all([scriptFacts(db), approvedKit(db)]);
  for (const { script, captions } of scripts) if (scriptProblems(script, facts).length || captionProblems(captions, { ...facts, hashtags: kit.hashtags }).length) return null;
  return `${lead(scripts.length)} · the wording checks passed · with words to post for each platform`;
}

/** Every script one task put on the Videos page. The task's own reference has to name one of them, and each has to be the script its fingerprint says. */
async function proposedLine(db: Db, ref: string, id: string): Promise<string | null> {
  const [task] = await db
    .select({ id: aiTasks.id, filedAs: aiTasks.resultRef, dryRun: aiTasks.dryRun })
    .from(aiMediaPosts)
    .innerJoin(aiTasks, eq(aiTasks.id, aiMediaPosts.proposedByTask))
    .where(eq(aiMediaPosts.id, id))
    .limit(1);
  if (!task || task.filedAs !== ref || task.dryRun) return null;
  const posts = await db.select({ script: aiMediaPosts.script, hash: aiMediaPosts.scriptHash, captions: aiMediaPosts.captions }).from(aiMediaPosts).where(eq(aiMediaPosts.proposedByTask, task.id));
  if (posts.some((p) => !p.captions || scriptHash(p.script) !== p.hash)) return null;
  return scriptsCheckedLine(db, posts.map((p) => ({ script: p.script, captions: p.captions! })), (n) => (n === 1 ? "A video script was put forward" : `${n} video scripts were put forward`));
}

/** The line shown under a checked result, or null when it cannot be confirmed. `store` is where videos are kept: without it a video cannot be confirmed. */
export async function verifyResult(db: Db, ref: string, store?: FileStore): Promise<string | null> {
  const result = resultOf(ref);
  if (!result) return null;
  if (result.kind === "video") return videoCheckedLine(db, store, ref, result.id);
  if (result.kind === "script") return proposedLine(db, ref, result.id);
  if (result.kind === "trial") {
    const kept = await trialContent(db, result.id);
    if (!kept) return null;
    if (isKeptScripts(kept)) return scriptsCheckedLine(db, kept.videoScripts, (n) => `Nothing was filed: ${n === 1 ? "the script was" : `${n} scripts were`} checked and kept with this task`);
    if (isKeptReport(kept)) return reportCheckedLine(kept.report, await keptWith(db, result.id), isPublicPage, REPORT_LEAD[kept.report.kind].trial);
    return checkedLine(kept, "Nothing was filed: the draft was checked and kept with this task");
  }

  if (result.kind === "report") {
    const [row] = await db
      .select({ report: aiReports, filedAs: aiTasks.resultRef, dryRun: aiTasks.dryRun, employeeId: aiTasks.employeeId })
      .from(aiReports)
      .innerJoin(aiTasks, eq(aiTasks.id, aiReports.taskId))
      .where(eq(aiReports.id, result.id))
      .limit(1);
    // It must be there, and be what its own task filed: a report made by another task proves nothing about this one.
    if (!row || row.filedAs !== ref || row.dryRun || row.report.employeeId !== row.employeeId) return null;
    const { report } = row;
    if ((report.kind !== "findings" && report.kind !== "summary") || report.body?.kind !== report.kind) return null;
    // Checked again from the stored record, against what the task itself read or was handed.
    return reportCheckedLine({ title: report.title, body: report.body }, await keptWith(db, report.taskId), isPublicPage, REPORT_LEAD[report.kind].filed);
  }

  const [row] = await db
    .select({ post: blogPosts, version: blogPostVersions })
    .from(blogPosts)
    .innerJoin(blogPostVersions, eq(blogPostVersions.id, blogPosts.currentVersionId))
    .where(eq(blogPosts.id, result.id))
    .limit(1);
  // It must be there, still a draft, and nothing may have been published from it.
  if (!row || row.post.publishedVersionId !== null || row.version.origin !== "ai_draft") return null;

  return checkedLine(contentOf(row.version), "A draft was filed");
}
