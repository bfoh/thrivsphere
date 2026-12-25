import type { Metadata } from "next";
import Link from "next/link";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { EmployeeForm } from "@/components/admin/ai-team/EmployeeForm";
import { lookAfterChoices } from "@/lib/ai-team/employee-queries";
import { ASK_FIRST_LATER, abilitiesOf, blankInput, inputFromTemplate } from "@/lib/ai-team/employees";
import { requireFounderPage } from "@/lib/ai-team/guard";
import { FORM_LIMITS, formValues } from "@/lib/ai-team/hiring-form";
import { stopState } from "@/lib/ai-team/queries";
import { TEMPLATES, templateByKey } from "@/lib/ai-team/templates";
import { TOOLS } from "@/lib/ai-team/tools/registry";
import { can } from "@/lib/authz";

export const metadata: Metadata = { title: "Hire an AI employee", robots: { index: false, follow: false } };

const BASE = "/admin/ai-team/employees/new";
const Chevron = () => (
  <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9.5 6l6 6-6 6" />
  </svg>
);

/** Hire an AI employee: first what to start from, then the form, filled in from that choice. */
export default async function NewEmployeePage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const actor = await requireFounderPage("aiteam:manage", { entity: "ai_employees", action: "view", detail: "opened the form to hire an AI employee" });
  const [stop, { from }] = await Promise.all([stopState(), searchParams]);
  const template = templateByKey(from);
  const head = { stop, viewerId: actor.userId, canStop: can(actor, "aiteam:stop") };

  if (!template && from !== "blank") {
    return (
      <div className="adm-page adm-page--narrow ait-page">
        <AiTeamHead title="Hire an AI employee" description="Choose what to start from. You can change anything on the next page, and nothing is saved until you say so." back={{ href: "/admin/ai-team", label: "AI team" }} {...head} />
        <ul className="ait-rows">
          {TEMPLATES.map((t) => (
            <li key={t.key}>
              <Link className="ait-row" href={`${BASE}?from=${t.key}`}>
                <span>
                  <span className="ait-row-ask">{t.name}</span>
                  <span className="ait-row-due">{t.hint}</span>
                  {t.usualCost && <span className="ait-row-due">{t.usualCost}</span>}
                </span>
                <Chevron />
              </Link>
            </li>
          ))}
          <li>
            <Link className="ait-row" href={`${BASE}?from=blank`}>
              <span>
                <span className="ait-row-ask">Start blank</span>
                <span className="ait-row-due">Write its role and duties yourself, and choose what it may do from what the system can already do.</span>
              </span>
              <Chevron />
            </Link>
          </li>
        </ul>
      </div>
    );
  }

  const owners = await lookAfterChoices();
  const input = template ? inputFromTemplate(template, actor.userId) : blankInput(TOOLS, actor.userId);
  return (
    <div className="adm-page adm-page--narrow ait-page">
      <AiTeamHead
        title={template ? `Hire a ${template.name.toLowerCase()}` : "Hire an AI employee"}
        description={
          template
            ? "This is the ready-made version. Change anything you like before you save it. How it goes about its work is built in."
            : "Its role and duties are yours to write. What it may do is chosen from what the system can already do."
        }
        back={{ href: BASE, label: "Start from" }}
        {...head}
      />
      <EmployeeForm mode="new" from={template?.key ?? "blank"} initial={formValues(input)} abilities={abilitiesOf(TOOLS)} owners={owners.map((o) => ({ id: o.id, name: o.name ?? "A colleague" }))} limits={FORM_LIMITS} askFirstLater={ASK_FIRST_LATER} />
    </div>
  );
}
