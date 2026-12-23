import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { can, canAccessClient, isStaff, type Actor, type Role } from "./authz";

/**
 * Tests for the authorisation policy.
 *
 * These are the rules that decide who can open a confidential record, so they
 * are worth asserting rather than assuming. The negative cases matter more
 * than the positive ones: it is easy to write a policy that lets the right
 * people in and quietly lets the wrong people in too.
 *
 * Run with: npm test
 */

const clientA: Actor = { userId: "u1", role: "client", status: "active", clientId: "c-A" };
const clientB: Actor = { userId: "u2", role: "client", status: "active", clientId: "c-B" };
const practitioner: Actor = { userId: "u3", role: "practitioner", status: "active" };
const supervisor: Actor = { userId: "u4", role: "supervisor", status: "active" };
const admin: Actor = { userId: "u5", role: "admin", status: "active" };
const suspendedAdmin: Actor = { userId: "u6", role: "admin", status: "suspended" };

describe("canAccessClient", () => {
  it("lets a client reach their own record", () => {
    assert.equal(canAccessClient(clientA, "c-A"), true);
  });

  it("refuses a client reaching another client's record", () => {
    assert.equal(canAccessClient(clientA, "c-B"), false);
    assert.equal(canAccessClient(clientB, "c-A"), false);
  });

  it("refuses a client with no linked record", () => {
    const orphan: Actor = { userId: "u7", role: "client", status: "active", clientId: null };
    assert.equal(canAccessClient(orphan, "c-A"), false);
  });

  it("lets staff reach any client record", () => {
    assert.equal(canAccessClient(practitioner, "c-A"), true);
    assert.equal(canAccessClient(admin, "c-B"), true);
  });

  it("refuses an unauthenticated caller", () => {
    assert.equal(canAccessClient(null, "c-A"), false);
  });

  it("refuses a suspended account regardless of role", () => {
    assert.equal(canAccessClient(suspendedAdmin, "c-A"), false);
  });
});

describe("can", () => {
  it("keeps clients away from staff capabilities", () => {
    for (const cap of ["notes:read", "notes:write", "audit:read", "catalogue:manage"] as const) {
      assert.equal(can(clientA, cap), false, `client should not hold ${cap}`);
    }
  });

  it("gives clients only their own-scope capabilities", () => {
    assert.equal(can(clientA, "client:read:own"), true);
    assert.equal(can(clientA, "appointment:book:own"), true);
    assert.equal(can(clientA, "client:read:any"), false);
  });

  it("lets practitioners do record work but not administration", () => {
    assert.equal(can(practitioner, "notes:write"), true);
    assert.equal(can(practitioner, "safeguarding:escalate"), true);
    // Amending someone else's note, editing prices and reading the access log
    // are deliberately above a practitioner.
    assert.equal(can(practitioner, "notes:amend"), false);
    assert.equal(can(practitioner, "catalogue:manage"), false);
    // A practitioner runs their own calendar, not their colleagues'.
    assert.equal(can(practitioner, "availability:manage"), true);
    assert.equal(can(practitioner, "availability:manage:any"), false);
    assert.equal(can(practitioner, "audit:read"), false);
  });

  it("lets supervisors amend notes and read reports", () => {
    assert.equal(can(supervisor, "notes:amend"), true);
    assert.equal(can(supervisor, "report:read"), true);
    assert.equal(can(supervisor, "audit:read"), false);
  });

  it("lets every staff role draft marketing, and only admins edit the brand kit", () => {
    assert.equal(can(practitioner, "marketing:write"), true);
    assert.equal(can(supervisor, "marketing:write"), true);
    assert.equal(can(clientA, "marketing:write"), false);
    assert.equal(can(practitioner, "brand:manage"), false);
    assert.equal(can(admin, "brand:manage"), true);
    assert.equal(can(admin, "analytics:read"), false);
  });

  it("gives admins the administrative capabilities", () => {
    assert.equal(can(admin, "audit:read"), true);
    assert.equal(can(admin, "catalogue:manage"), true);
    assert.equal(can(admin, "availability:manage:any"), true);
    assert.equal(can(admin, "payment:read:any"), true);
  });

  it("gives every staff role the supervision sheets and worksheets", () => {
    // The owner and admin oversee these, so access must not stop at practitioners.
    const founder: Actor = { userId: "u8", role: "founder", status: "active" };
    for (const staff of [practitioner, supervisor, admin, founder]) {
      for (const cap of ["supervision:read", "supervision:write", "worksheet:manage"] as const) {
        assert.equal(can(staff, cap), true, `${staff.role} should hold ${cap}`);
      }
    }
  });

  it("gives every staff role the resource library, and no client", () => {
    const founder: Actor = { userId: "u9", role: "founder", status: "active" };
    for (const staff of [practitioner, supervisor, admin, founder]) {
      assert.equal(can(staff, "library:read"), true, `${staff.role} should hold library:read`);
    }
    // The owner's materials are for delivering sessions, not for browsing in the portal.
    assert.equal(can(clientA, "library:read"), false);
    assert.equal(can(suspendedAdmin, "library:read"), false);
  });

  it("keeps a finalised supervision sheet's correction at supervisor level", () => {
    // Amendments reuse notes:amend, so a practitioner cannot rewrite a locked sheet.
    assert.equal(can(practitioner, "notes:amend"), false);
    assert.equal(can(supervisor, "notes:amend"), true);
  });

  it("lets a client complete their own worksheets and nothing on the staff side", () => {
    assert.equal(can(clientA, "worksheet:complete:own"), true);
    for (const cap of ["supervision:read", "supervision:write", "worksheet:manage"] as const) {
      assert.equal(can(clientA, cap), false, `client should not hold ${cap}`);
    }
    // Staff enter answers through worksheet:manage, not the client's capability.
    assert.equal(can(practitioner, "worksheet:complete:own"), false);
  });

  it("strips every capability from a suspended account", () => {
    assert.equal(can(suspendedAdmin, "supervision:read"), false);
    assert.equal(can(suspendedAdmin, "audit:read"), false);
    assert.equal(can(suspendedAdmin, "client:read:any"), false);
  });

  it("refuses an unauthenticated caller", () => {
    assert.equal(can(null, "client:read:own"), false);
  });
});

describe("isStaff", () => {
  it("is false for clients and true for staff roles", () => {
    assert.equal(isStaff(clientA), false);
    assert.equal(isStaff(practitioner), true);
    assert.equal(isStaff(supervisor), true);
    assert.equal(isStaff(admin), true);
  });

  it("is false for a suspended staff account", () => {
    assert.equal(isStaff(suspendedAdmin), false);
  });
});

describe("ratings and reviews", () => {
  const actor = (role: Role): Actor => ({ userId: "u", role, status: "active" });
  it("lets every practitioner read ratings of their own sessions", () => {
    for (const role of ["practitioner", "supervisor", "admin", "founder"] as Role[]) assert.ok(can(actor(role), "rating:read:own"), role);
  });
  it("keeps vetting reviews to the founder and admins", () => {
    assert.ok(can(actor("founder"), "review:moderate"));
    assert.ok(can(actor("admin"), "review:moderate"));
    assert.ok(!can(actor("practitioner"), "review:moderate"));
    assert.ok(!can(actor("supervisor"), "review:moderate"));
    assert.ok(!can(actor("client"), "rating:read:own"));
  });
});

