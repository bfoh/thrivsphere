"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { recordAudit } from "@/lib/audit";
import { ForbiddenError, UnauthenticatedError, type Actor, type Capability } from "@/lib/authz";
import { requireCapability } from "@/lib/guard";
import { addSharedMailbox, createSharedMailbox, disconnect, joinInLark, leaveInLark, removeSharedMailbox, saveSignature, setSharedAccess, sharedMailboxesToAdd, type Signature } from "@/lib/mail/accounts";
import { MailError } from "@/lib/mail/errors";
import { isUuid, listMailboxes } from "@/lib/mail/mailboxes";
import { mailContext, requireMailContext } from "@/lib/mail/server";
import { addStaffAddress, giveStaffAddress, staffAddresses, type StaffAddress } from "@/lib/mail/staff-addresses";

/** Mail settings. Reading and sending are routes under /api/admin/mail, because an email can be larger than an action accepts. */

export type MailActionState = { status: "idle" | "ok" | "error"; message: string };

async function run(capability: Capability, detail: string, work: (actor: Actor) => Promise<string>): Promise<MailActionState> {
  try {
    const actor = await requireCapability(capability, { entity: "mail_settings", action: "update", detail });
    const message = await work(actor);
    revalidatePath("/admin/mail", "layout");
    return { status: "ok", message };
  } catch (err) {
    if (err instanceof UnauthenticatedError) return { status: "error", message: "Your session has expired. Please sign in again." };
    if (err instanceof ForbiddenError) return { status: "error", message: capability === "mail:manage" ? "Only the founder can do this." : err.message };
    if (err instanceof MailError) return { status: "error", message: err.message };
    console.error("[mail] settings", err instanceof Error ? err.name : "error");
    return { status: "error", message: "Something went wrong. Please try again." };
  }
}

const str = (fd: FormData, name: string) => {
  const v = fd.get(name);
  return typeof v === "string" ? v.trim() : "";
};

export async function disconnectMail(): Promise<MailActionState> {
  return run("mail:use", "disconnect Lark Mail requested", async (actor) => {
    const gone = await disconnect(requireMailContext(), actor.userId);
    if (!gone) return "Already disconnected.";
    await recordAudit({ actorId: actor.userId, action: "delete", entity: "mail_connections", entityId: actor.userId, detail: `disconnected Lark mailbox ${gone.address}` });
    return "Disconnected. Your email is still in Lark.";
  });
}

export async function saveMailSignature(input: { mailbox: string } & Signature): Promise<MailActionState> {
  return run("mail:use", "saved an email signature", async (actor) => {
    const { mailboxes } = await listMailboxes(getDb(), actor);
    if (typeof input?.html !== "string" || !["card", "own", "none"].includes(input.kind) || !mailboxes.some((m) => m.key === input.mailbox)) throw new MailError("no_access", "You don't have access to this mailbox.");
    await saveSignature(getDb(), actor.userId, input.mailbox, { kind: input.kind, name: input.name, position: input.position, phone: input.phone, html: input.html, onReplies: input.onReplies === true });
    return "Signature saved.";
  });
}

export async function findSharedMailboxes(): Promise<MailActionState & { addresses: string[] }> {
  let addresses: string[] = [];
  const state = await run("mail:manage", "looked for Lark public mailboxes", async (actor) => {
    addresses = await sharedMailboxesToAdd(requireMailContext(), actor);
    return addresses.length > 0 ? "" : "Lark doesn't have any other shared mailboxes. Create one instead.";
  });
  return { ...state, addresses };
}

export async function addShared(_prev: MailActionState, fd: FormData): Promise<MailActionState> {
  const address = str(fd, "address");
  return run("mail:manage", "add a shared mailbox requested", async (actor) => {
    const box = await addSharedMailbox(requireMailContext(), actor, { address, name: str(fd, "name") });
    await recordAudit({ actorId: actor.userId, action: "create", entity: "mail_shared_mailboxes", entityId: box.id, detail: `shared mailbox ${box.address} set up` });
    if (box.joined !== "done") return `${box.address} is set up here, but you couldn't be added to it in Lark. ${BY_HAND}`;
    return `${box.address} is ready. Choose who can use it below.`;
  });
}

const BY_HAND = "Do that in the Lark Admin Console, under Product Settings → Mail → Address Management → Public Mailbox.";

/** Makes a real address in Lark. The page asks the founder to confirm first. */
export async function createShared(input: { localPart: string; name: string; userIds: string[] }): Promise<MailActionState> {
  return run("mail:manage", "create a shared mailbox requested", async (actor) => {
    const { localPart, name, userIds } = input ?? {};
    if (typeof localPart !== "string" || typeof name !== "string" || !Array.isArray(userIds) || userIds.length > 100 || !userIds.every(isUuid)) {
      throw new MailError("invalid", "That request wasn't understood. Please refresh and try again.");
    }
    const box = await createSharedMailbox(requireMailContext(), actor, { localPart, name, userIds });
    await recordAudit({ actorId: actor.userId, action: "create", entity: "mail_shared_mailboxes", entityId: box.id, detail: `shared mailbox ${box.address} created in Lark for ${box.people.map((p) => p.who).join(", ")}` });
    const names = (joined: string) => box.people.filter((p) => p.joined === joined).map((p) => p.who).join(", ");
    return [
      `${box.address} has been created. It can take a few minutes before email arrives.`,
      names("waiting") && `Added once they connect their Lark account: ${names("waiting")}.`,
      names("failed") && `Couldn't be added in Lark: ${names("failed")}. Untick and tick them below to try again.`,
    ]
      .filter(Boolean)
      .join(" ");
  });
}

/** Everyone in Lark and their business address, for the founder. */
export async function findStaffAddresses(): Promise<MailActionState & { people: StaffAddress[] }> {
  let people: StaffAddress[] = [];
  const state = await run("mail:manage", "looked at staff addresses in Lark", async () => {
    people = await staffAddresses(requireMailContext());
    return people.length > 0 ? "" : "Lark didn't list anyone.";
  });
  return { ...state, people };
}

/** Adds a real person to Lark, who is emailed an invitation. The page asks the founder to confirm first. */
export async function addStaff(input: { name: string; email: string; localPart: string }): Promise<MailActionState> {
  return run("mail:manage", "add a staff address requested", async (actor) => {
    const { name, email, localPart } = input ?? {};
    if (![name, email, localPart].every((v) => typeof v === "string" && v.length <= 254)) throw new MailError("invalid", "That request wasn't understood. Please refresh and try again.");
    const added = await addStaffAddress(requireMailContext(), { name, email, localPart });
    await recordAudit({ actorId: actor.userId, action: "create", entity: "mail_staff_addresses", detail: `${added.address} created in Lark for ${added.name}` });
    return `${added.address} has been created for ${added.name}. Lark is sending an invitation to ${added.email}. They can use the address once they accept it.`;
  });
}

export async function giveStaff(input: { personId: string; localPart: string }): Promise<MailActionState> {
  return run("mail:manage", "give a staff address requested", async (actor) => {
    const { personId, localPart } = input ?? {};
    if (![personId, localPart].every((v) => typeof v === "string" && v.length <= 254)) throw new MailError("invalid", "That request wasn't understood. Please refresh and try again.");
    const given = await giveStaffAddress(requireMailContext(), { personId, localPart });
    await recordAudit({ actorId: actor.userId, action: "create", entity: "mail_staff_addresses", detail: `${given.address} given in Lark to ${given.name}` });
    return `${given.name} now has ${given.address}. It can take a few minutes before email arrives.`;
  });
}

export async function changeSharedAccess(input: { mailboxId: string; userId: string; allowed: boolean }): Promise<MailActionState> {
  return run("mail:manage", "shared mailbox access change requested", async (actor) => {
    if (!isUuid(input?.mailboxId) || !isUuid(input?.userId)) throw new MailError("invalid", "That request wasn't understood. Please refresh and try again.");
    const allowed = input.allowed === true;
    const { address, who } = await setSharedAccess(getDb(), actor, { mailboxId: input.mailboxId, userId: input.userId, allowed });
    await recordAudit({ actorId: actor.userId, action: "update", entity: "mail_shared_mailboxes", entityId: input.mailboxId, detail: `${who} ${allowed ? "given" : "lost"} access to ${address}` });
    const ctx = mailContext();
    const lark = !ctx ? "failed" : await (allowed ? joinInLark : leaveInLark)(ctx, input.userId, [address]);
    if (allowed) {
      if (lark === "waiting") return `${who} can use ${address} once they connect their Lark account.`;
      return lark === "done" ? `${who} can use ${address}.` : `${who} has access here, but also needs adding to ${address} in Lark. ${BY_HAND}`;
    }
    return lark === "done" ? `${who} can no longer use ${address}.` : `${who} can no longer use ${address} here, but may still see it in the Lark app. Remove them there too. ${BY_HAND}`;
  });
}

export async function removeShared(mailboxId: string): Promise<MailActionState> {
  return run("mail:manage", "remove a shared mailbox requested", async (actor) => {
    const address = isUuid(mailboxId) ? await removeSharedMailbox(getDb(), mailboxId) : null;
    if (!address) return "That mailbox was already removed.";
    await recordAudit({ actorId: actor.userId, action: "delete", entity: "mail_shared_mailboxes", entityId: mailboxId, detail: `shared mailbox ${address} removed from the back office` });
    return `${address} is no longer used here. Nothing in Lark has changed.`;
  });
}
