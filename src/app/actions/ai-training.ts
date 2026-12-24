"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { advanceTask } from "@/lib/ai-team/advance";
import type { AiTeamFormState } from "@/lib/ai-team/form-state";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { aiTeamContext, teamDeps } from "@/lib/ai-team/server";
import { MOST_TESTS_IN_USE, addStartingTests, saveTaskAsTest } from "@/lib/ai-team/training/cases";
import type { LessonKind } from "@/lib/ai-team/training/compile";
import { proposeLesson, refuseLesson, restoreLesson, retireLesson, saveLesson, setCaseActive, type Saved } from "@/lib/ai-team/training/lessons";
import { bringUpToDate } from "@/lib/ai-team/training/update";

/**
 * Training: what people decide about what AI employees are taught.
 *
 * Every action here is the founder's alone (`aiteam:train`), and each is audited under the
 * person's own name by the access check. A decision changes the lesson at once. The AI employees
 * it reaches are then brought up to date: their saved tests are run against the new version
 * first, or it is put into use without them, whichever the person chose, and which is recorded.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE = "/admin/ai-team/training";
const failed = (message: string): AiTeamFormState => ({ status: "error", message });

function text(fd: FormData, name: string) {
  const v = fd.get(name);
  return typeof v === "string" ? v : "";
}
function idOf(fd: FormData, name = "id"): string | undefined {
  const id = text(fd, name);
  return UUID.test(id) ? id : undefined;
}

/** What a form says about one lesson's wording. "Applies to" is one AI employee, or everyone. */
function wording(fd: FormData) {
  const scope = text(fd, "for");
  return { kind: text(fd, "kind") as LessonKind, title: text(fd, "title"), body: text(fd, "body"), employeeId: UUID.test(scope) ? scope : null, scopeGiven: scope === "everyone" || UUID.test(scope) };
}

/**
 * Bring the AI employees a decision reaches up to date. `test` runs their saved tests against
 * the new version first: those are paid runs, started once the page has been sent. Returns how
 * it went, for the page that follows: tests (running), held (one could not be brought up to
 * date, and the Training page says which), or live.
 */
async function carryThrough(employeeIds: string[], by: string, test: boolean, reason: string): Promise<"tests" | "held" | "live"> {
  const ctx = aiTeamContext();
  let started = 0;
  let held = 0;
  for (const employeeId of employeeIds) {
    const brought = await bringUpToDate(teamDeps(), employeeId, by, { test, reason, connected: !!ctx });
    if (!brought.ok) held++;
    else if (brought.state === "testing") {
      started += brought.taskIds.length;
      for (const taskId of brought.taskIds) after(() => advanceTask(ctx!, taskId).catch((err) => console.error("[ai-team] could not start a saved test", { taskId, err })));
    }
  }
  return held ? "held" : started ? "tests" : "live";
}

async function decided(saved: Saved, by: string, fd: FormData, verb: string, done: string, to: (lessonId: string) => string): Promise<AiTeamFormState> {
  if (!saved.ok) return failed(saved.message);
  const then = await carryThrough(saved.employeeIds, by, text(fd, "then") !== "skip", `${verb} the ${saved.label}.`);
  revalidatePath("/admin/ai-team", "layout");
  redirect(`${to(saved.lessonId)}?done=${done}&then=${then}`);
}

/** Add a fact, rule or method by hand. It is filed as proposed, and changes nothing until it is accepted. */
export async function addLessonAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const actor = await requireAiTeam("aiteam:train", { entity: "ai_lessons", action: "create", detail: "proposed something to teach the AI team" });
  const w = wording(fd);
  if (!w.scopeGiven) return failed("Choose who this is for.");
  const saved = await proposeLesson(teamDeps(), actor.userId, w);
  if (!saved.ok) return failed(saved.message);
  revalidatePath("/admin/ai-team", "layout");
  redirect(`${BASE}/${saved.lessonId}?done=added`);
}

/** Accept a proposed lesson, as proposed or reworded, or change the wording of one in force. */
export async function saveLessonAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const actor = await requireAiTeam("aiteam:train", { entity: "ai_lessons", entityId: id, action: "update", detail: "accepted or reworded something the AI team is taught" });
  if (!id) return failed("That could not be found.");
  const w = wording(fd);
  if (!w.scopeGiven) return failed("Choose who this is for.");
  const accepting = text(fd, "mode") !== "reword";
  const saved = await saveLesson(teamDeps(), actor.userId, id, { ...w, reason: text(fd, "reason"), phrase: text(fd, "phrase") });
  return decided(saved, actor.userId, fd, accepting ? "Accepted" : "Reworded", accepting ? "accepted" : "changed", (lessonId) => (accepting ? BASE : `${BASE}/${lessonId}`));
}

/** Refuse a proposed lesson. No AI employee ever reads it. */
export async function refuseLessonAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const actor = await requireAiTeam("aiteam:train", { entity: "ai_lessons", entityId: id, action: "update", detail: "refused something proposed for the AI team" });
  if (!id) return failed("That could not be found.");
  const saved = await refuseLesson(teamDeps(), actor.userId, id);
  if (!saved.ok) return failed(saved.message);
  revalidatePath("/admin/ai-team", "layout");
  redirect(`${BASE}?done=refused`);
}

/** Take a lesson out of force. */
export async function retireLessonAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const actor = await requireAiTeam("aiteam:train", { entity: "ai_lessons", entityId: id, action: "update", detail: "retired something the AI team was taught" });
  if (!id) return failed("That could not be found.");
  return decided(await retireLesson(teamDeps(), id), actor.userId, fd, "Retired", "retired", (lessonId) => `${BASE}/${lessonId}`);
}

/** Bring back a retired lesson, or an earlier wording of one. */
export async function restoreLessonAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const actor = await requireAiTeam("aiteam:train", { entity: "ai_lessons", entityId: id, action: "update", detail: "restored something the AI team was taught" });
  if (!id) return failed("That could not be found.");
  const number = Number(text(fd, "number") || "x");
  const saved = await restoreLesson(teamDeps(), actor.userId, id, Number.isInteger(number) && number > 0 ? number : null, text(fd, "reason"));
  return decided(saved, actor.userId, fd, "Restored", "restored", (lessonId) => `${BASE}/${lessonId}`);
}

/** Bring one AI employee up to date with everything in force, with or without running its saved tests first. */
export async function bringUpToDateAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const actor = await requireAiTeam("aiteam:train", { entity: "ai_employees", entityId: id, action: "update", detail: "brought an AI employee up to date with its training" });
  if (!id) return failed("That AI employee could not be found.");
  const ctx = aiTeamContext();
  const brought = await bringUpToDate(teamDeps(), id, actor.userId, { test: text(fd, "then") !== "skip", reason: "Brought up to date with Training.", connected: !!ctx });
  if (!brought.ok) return failed(brought.message);
  if (brought.state === "testing") for (const taskId of brought.taskIds) after(() => advanceTask(ctx!, taskId).catch((err) => console.error("[ai-team] could not start a saved test", { taskId, err })));
  revalidatePath("/admin/ai-team", "layout");
  redirect(`${BASE}?done=updated&then=${brought.state === "testing" ? "tests" : "live"}`);
}

/** Stop using a saved test, or use it again. */
export async function setTestInUseAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  await requireAiTeam("aiteam:train", { entity: "ai_test_cases", entityId: id, action: "update", detail: "changed whether a saved test is used" });
  const set = id ? await setCaseActive(teamDeps(), id, text(fd, "active") === "1") : "missing";
  if (set === "missing") return failed("That saved test could not be found.");
  if (set === "full") return failed(`It already has ${MOST_TESTS_IN_USE} saved tests in use, which is the most it may have. Stop using another first.`);
  revalidatePath("/admin/ai-team", "layout");
  const back = text(fd, "back");
  redirect(back.startsWith(`${BASE}/`) && !back.includes("//") ? back : BASE);
}

/**
 * Save a task that has ended as a test for the AI employee that did it. Saving costs nothing:
 * the test is run, as a paid task that files nothing, before a later change to it comes into use.
 */
export async function saveTaskAsTestAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const actor = await requireAiTeam("aiteam:train", { entity: "ai_test_cases", action: "create", detail: "saved a task as a test" });
  if (!id) return failed("That task could not be found.");
  const outcome = text(fd, "outcome");
  const dollars = text(fd, "under").trim();
  const under = dollars === "" ? null : Math.round(Number(dollars) * 100);
  if (under !== null && !Number.isFinite(under)) return failed("Give the cost as a number of dollars, or leave it empty.");
  const saved = await saveTaskAsTest(teamDeps(), actor.userId, id, {
    title: text(fd, "title"),
    outcome: outcome === "filed" || outcome === "nothing_filed" ? outcome : "either",
    asked: text(fd, "asked") === "1",
    without: text(fd, "without"),
    containing: text(fd, "containing"),
    underCents: under,
  });
  if (!saved.ok) return failed(saved.message);
  revalidatePath("/admin/ai-team", "layout");
  redirect(`${BASE}/employee/${saved.employeeId}?done=saved#saved-tests`);
}

/** Give a ready-made AI employee the starting tests it does not have yet. Adding them costs nothing. */
export async function addStartingTestsAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const actor = await requireAiTeam("aiteam:train", { entity: "ai_employees", entityId: id, action: "update", detail: "added the starting tests for an AI employee" });
  if (!id) return failed("That AI employee could not be found.");
  const out = await addStartingTests(teamDeps(), actor.userId, id);
  revalidatePath("/admin/ai-team", "layout");
  if (out.message) return failed(out.message);
  redirect(`${BASE}/employee/${id}?done=added#saved-tests`);
}
