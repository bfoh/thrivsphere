import type { EmployeeFormLimits, EmployeeFormValues } from "@/components/admin/ai-team/EmployeeForm";
import { HIRING, TASK_BUDGET } from "./config";
import type { EmployeeInput } from "./employees";
import { mayUse } from "./rules";

/** What the hiring form is handed by its two pages: an AI employee's settings as the form holds them, and the form's limits. */

export const formValues = (input: EmployeeInput): EmployeeFormValues => ({
  name: input.name,
  role: input.role,
  duties: input.duties,
  tools: Object.fromEntries(Object.keys(input.tools).map((key) => [key, mayUse({ tools: input.tools }, key) !== null])),
  ownerId: input.ownerId ?? "",
  taskBudget: input.taskBudgetCents / 100,
  monthlyBudget: input.monthlyBudgetCents / 100,
  weekly: input.weeklyItemLimit,
});

export const FORM_LIMITS: EmployeeFormLimits = {
  name: HIRING.name,
  role: HIRING.role,
  duties: HIRING.duties,
  reason: HIRING.reason,
  task: { min: TASK_BUDGET.minCents / 100, max: TASK_BUDGET.maxCents / 100 },
  monthly: { min: HIRING.monthlyCents.min / 100, max: HIRING.monthlyCents.max / 100 },
  weekly: HIRING.weekly,
};
