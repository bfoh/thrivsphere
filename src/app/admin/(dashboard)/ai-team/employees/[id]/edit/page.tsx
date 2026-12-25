import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { Notice } from "@/components/admin/ui";
import { EmployeeForm } from "@/components/admin/ai-team/EmployeeForm";
import { lookAfterChoices, pendingVersion } from "@/lib/ai-team/employee-queries";
import { ASK_FIRST_LATER, abilitiesOf, employeeWithVersion, inputOf } from "@/lib/ai-team/employees";
import { requireFounderPage } from "@/lib/ai-team/guard";
import { FORM_LIMITS, formValues } from "@/lib/ai-team/hiring-form";
import { stopState } from "@/lib/ai-team/queries";
import { TOOLS, withEveryoneTools } from "@/lib/ai-team/tools/registry";
import { testEstimate } from "@/lib/ai-team/training/tests";
import { can } from "@/lib/authz";

export const metadata: Metadata = { title: "Change an AI employee", robots: { index: false, follow: false } };
/** Saved tests, when the person asks for them, start once the page has been sent. */
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Change an AI employee: the hiring form, filled in with what it is now. */
export default async function EditEmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const actor = await requireFounderPage("aiteam:manage", { entity: "ai_employees", entityId: id, action: "view", detail: "opened the form to change an AI employee" });
  const db = getDb();
  const [stop, row, owners, waiting] = await Promise.all([stopState(), employeeWithVersion(db, id), lookAfterChoices(), pendingVersion(id)]);
  if (!row) notFound();
  const tests = await testEstimate(db, id, row.live.taskBudgetCents);

  return (
    <div className="adm-page adm-page--narrow ait-page">
      <AiTeamHead
        title={`Change ${row.employee.name}`}
        description="A change makes a new version, kept in its history with your reason. The one in use now is kept too, and can be brought back."
        back={{ href: `/admin/ai-team/employees/${id}`, label: row.employee.name }}
        stop={stop}
        viewerId={actor.userId}
        canStop={can(actor, "aiteam:stop")}
      />
      {waiting && (
        <Notice tone="warn">
          <span>
            Version {waiting.number} is still waiting for its saved tests, and this form shows the version in use, not that one. A change saved here to its role, duties, abilities or usual limit for one task replaces version {waiting.number}: it
            will not come into use, and its tests finish for nothing.
          </span>
        </Notice>
      )}
      <EmployeeForm
        mode="edit"
        id={id}
        name={row.employee.name}
        tests={tests.cases ? { cases: tests.cases, likelyCents: tests.likelyCents } : null}
        // An ability every AI employee now has, added to the system since this version was made, shows as on: saving gives it, and says so.
        initial={formValues({ ...inputOf(row.employee, row.live), tools: withEveryoneTools(row.live.tools, TOOLS).tools })}
        abilities={abilitiesOf(TOOLS)}
        owners={owners.map((o) => ({ id: o.id, name: o.name ?? "A colleague" }))}
        limits={FORM_LIMITS}
        askFirstLater={ASK_FIRST_LATER}
      />
    </div>
  );
}
