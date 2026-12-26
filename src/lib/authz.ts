/**
 * Authorisation policy.
 *
 * Pure functions with no database, no framework and no identity provider, so
 * the rules that decide who may see a client record can be read — and tested —
 * on their own. Everything here answers "is this allowed?"; nothing here
 * fetches or logs. `src/lib/guard.ts` does that part.
 */

export type Role = "client" | "practitioner" | "supervisor" | "admin" | "founder";

/** Who is asking. Built by the session layer from the identity provider. */
export type Actor = {
  userId: string;
  role: Role;
  status: "active" | "suspended" | "deleted";
  /** Set when the actor is themselves a client. */
  clientId?: string | null;
};

/**
 * Capabilities, named for what someone is trying to do rather than for a
 * table. Adding a practitioner tier later means editing this map, not hunting
 * for role checks scattered through route handlers.
 */
export type Capability =
  | "client:read:own"
  | "client:read:any"
  | "client:write:any"
  | "intake:read"
  | "notes:read"
  | "notes:write"
  | "notes:amend"
  | "safeguarding:read"
  | "safeguarding:write"
  | "safeguarding:escalate"
  | "incident:write"
  | "referral:write"
  // Supervision & next-session planning sheets, and the worksheets staff set.
  | "supervision:read"
  | "supervision:write"
  | "worksheet:manage"
  // A client filling in a worksheet set for them, on their own record only.
  | "worksheet:complete:own"
  // The resource library: guides, teaching slides and client materials.
  | "library:read"
  | "appointment:book:own"
  | "appointment:manage:any"
  | "availability:manage"
  // Manage another practitioner's calendar: allocating work across the team.
  | "availability:manage:any"
  | "payment:read:own"
  | "payment:read:any"
  | "document:read:own"
  | "document:write:any"
  | "enquiry:manage"
  // Writing blog posts. Approving them is a separate rule (blog-rules).
  | "blog:write"
  // The Brand & Marketing hub: drafting, the photo library, graphics, AI help.
  | "marketing:write"
  // Editing the Brand Kit. Only the founder approves it.
  | "brand:manage"
  // Their own Lark mailbox, and any shared one they have been given.
  | "mail:use"
  // The email assistant, on their own mailbox. Founder only, and only where it is switched on.
  | "mail:assistant"
  // Shared mailboxes and who may open them. Founder only.
  | "mail:manage"
  // ThrivMeet's usage, limits and everyone's meeting records.
  | "meet:manage"
  // Ratings clients give their sessions: a practitioner reads those of their own sessions.
  | "rating:read:own"
  // Every rating, and vetting the reviews clients ask to share on the website.
  | "review:moderate"
  | "discount:manage"
  | "catalogue:manage"
  | "report:read"
  | "audit:read"
  // Seeing the team, and removing a colleague who has left.
  | "staff:read"
  | "staff:remove"
  // Founder-only: running the organisation rather than delivering the service.
  | "staff:manage"
  | "role:assign"
  | "revenue:read"
  | "analytics:read"
  | "hr:read"
  | "hr:manage"
  | "accounting:read"
  | "accounting:manage"
  // The AI team: AI employees that prepare drafts, checks and reports for a person to approve.
  // Seeing it, giving a task, answering what an AI employee asks, and stopping everything.
  | "aiteam:view"
  | "aiteam:assign"
  | "aiteam:answer"
  | "aiteam:stop"
  // Approving a finished video to go out in public on the business's accounts.
  | "aiteam:publish"
  // Founder only: hiring, editing, pausing, budgets, the weekly limit on posts, and starting
  // again after a stop.
  | "aiteam:manage"
  // Founder only: accepting a rule or method an AI employee then keeps to.
  | "aiteam:train";

const CLIENT_CAPS: Capability[] = [
  "client:read:own",
  "appointment:book:own",
  "payment:read:own",
  "document:read:own",
  "worksheet:complete:own",
];

/**
 * A practitioner can do the clinical-record work but deliberately cannot edit
 * the price list, read the audit log, or amend someone else's notes.
 */
const PRACTITIONER_CAPS: Capability[] = [
  "client:read:any",
  "client:write:any",
  "intake:read",
  "notes:read",
  "notes:write",
  "safeguarding:read",
  "safeguarding:write",
  "safeguarding:escalate",
  "incident:write",
  "referral:write",
  // Website enquiries and callback requests: practitioners arrange the
  // consultation with the person (owner's decision, 21 November 2026).
  "enquiry:manage",
  "appointment:manage:any",
  "availability:manage",
  "document:write:any",
  "supervision:read",
  "supervision:write",
  "worksheet:manage",
  "library:read",
  // The founder and practitioners write blog posts; a reviewer approves each
  // one before it goes on the website (21 November 2026).
  "blog:write",
  // The marketing hub: anyone who writes can draft; approval follows the
  // blog's rule (owner's decision, 21 November 2026).
  "marketing:write",
  // Every member of staff has a business mailbox. Which shared ones they may
  // open is decided for each person, in Mail settings.
  "mail:use",
  // Ratings of their own sessions, without the client's name (owner's decision, 23 December 2026).
  "rating:read:own",
];

const SUPERVISOR_CAPS: Capability[] = [
  ...PRACTITIONER_CAPS,
  "notes:amend",
  "report:read",
];

const ADMIN_CAPS: Capability[] = [
  ...SUPERVISOR_CAPS,
  "availability:manage:any",
  "payment:read:any",
  "catalogue:manage",
  // Concessions, discount codes and free sessions (owner's decision: founder
  // and admins, 21 November 2026).
  "discount:manage",
  "audit:read",
  "staff:read",
  "staff:remove",
  "brand:manage",
  "meet:manage",
  // Reading every rating and publishing reviews: the founder and admins, never a practitioner
  // vetting reviews of their own sessions alone (owner's decision, 23 December 2026).
  "review:moderate",
  // The AI team. An admin may use it, may always stop it, and may approve a finished video to be
  // posted (owner's decision, 26 December 2026); only the founder hires, trains and starts it
  // again. An admin the AI team is not open to reaches none of it.
  "aiteam:view",
  "aiteam:assign",
  "aiteam:answer",
  "aiteam:stop",
  "aiteam:publish",
];

/**
 * The founder owns the service: everything an admin can do, plus the things
 * that decide who else gets in and how the organisation is run.
 *
 * Separating this from `admin` is what makes it possible to give someone full
 * operational access — every client record, every payment — without also
 * handing them the ability to remove the founder or change their own role.
 */
const FOUNDER_CAPS: Capability[] = [
  ...ADMIN_CAPS,
  "staff:manage",
  "role:assign",
  "mail:manage",
  "mail:assistant",
  "revenue:read",
  "analytics:read",
  "hr:read",
  "hr:manage",
  "accounting:read",
  "accounting:manage",
  "aiteam:manage",
  "aiteam:train",
];

const CAPABILITIES: Record<Role, Capability[]> = {
  client: CLIENT_CAPS,
  practitioner: PRACTITIONER_CAPS,
  supervisor: SUPERVISOR_CAPS,
  admin: ADMIN_CAPS,
  founder: FOUNDER_CAPS,
};

/**
 * Whether an actor holds a capability.
 *
 * A suspended or deleted account holds nothing, whatever its role — checked
 * first so that revoking access is immediate rather than dependent on every
 * call site remembering to look at status.
 */
export function can(actor: Actor | null, capability: Capability): boolean {
  if (!actor) return false;
  if (actor.status !== "active") return false;
  return CAPABILITIES[actor.role].includes(capability);
}

/**
 * Whether an actor may reach a particular client's record.
 *
 * Staff need the general capability; a client only ever reaches their own.
 * This is the check that stops one client reading another's notes by guessing
 * an id, so it is deliberately separate from `can`.
 */
export function canAccessClient(actor: Actor | null, clientId: string): boolean {
  if (!actor) return false;
  if (actor.status !== "active") return false;
  if (actor.role === "client") return actor.clientId === clientId;
  return can(actor, "client:read:any");
}

/** Roles that belong in the back office rather than the client portal. */
export const STAFF_ROLES: Role[] = ["practitioner", "supervisor", "admin", "founder"];

export function isStaff(actor: Actor | null): boolean {
  return !!actor && actor.status === "active" && STAFF_ROLES.includes(actor.role);
}

/** Roles only a founder may grant or modify. */
export const PRIVILEGED_ROLES: Role[] = ["admin", "founder"];

/** Thrown by the guard; mapped to 403 at the route boundary. */
export class ForbiddenError extends Error {
  constructor(message = "You do not have permission to do that.") {
    super(message);
    this.name = "ForbiddenError";
  }
}

/** Thrown when there is no signed-in user at all; mapped to 401. */
export class UnauthenticatedError extends Error {
  constructor(message = "You need to be signed in.") {
    super(message);
    this.name = "UnauthenticatedError";
  }
}
