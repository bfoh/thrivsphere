"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { recordAudit } from "@/lib/audit";
import { ForbiddenError, UnauthenticatedError, type Actor, type Capability } from "@/lib/authz";
import { requireCapability } from "@/lib/guard";
import { addSharedMailbox, disconnect, removeSharedMailbox, saveSignature, setSharedAccess, sharedMailboxesToAdd, type Signature } from "@/lib/mail/accounts";
import { MailError } from "@/lib/mail/errors";
import { isUuid, listMailboxes } from "@/lib/mail/mailboxes";
import { requireMailContext } from "@/lib/mail/server";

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
    if (err instanceof ForbiddenError) return { status: "error", message: capability === "mail:manage" ? "Only the founder can manage shared mailboxes." : err.message };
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
    return addresses.length > 0 ? "" : "Lark doesn't list any other public mailboxes you belong to. Create one in the Lark Admin Console and add yourself as a member, then look again.";
  });
  return { ...state, addresses };
}

export async function addShared(_prev: MailActionState, fd: FormData): Promise<MailActionState> {
  const address = str(fd, "address");
  return run("mail:manage", "add a shared mailbox requested", async (actor) => {
    const box = await addSharedMailbox(requireMailContext(), actor, { address, name: str(fd, "name") });
    await recordAudit({ actorId: actor.userId, action: "create", entity: "mail_shared_mailboxes", entityId: box.id, detail: `shared mailbox ${box.address} set up` });
    return `${box.address} is ready. Choose who can use it below.`;
  });
}

export async function changeSharedAccess(input: { mailboxId: string; userId: string; allowed: boolean }): Promise<MailActionState> {
  return run("mail:manage", "shared mailbox access change requested", async (actor) => {
    if (!isUuid(input?.mailboxId) || !isUuid(input?.userId)) throw new MailError("invalid", "That request wasn't understood. Please refresh and try again.");
    const allowed = input.allowed === true;
    const { address, who } = await setSharedAccess(getDb(), actor, { mailboxId: input.mailboxId, userId: input.userId, allowed });
    await recordAudit({ actorId: actor.userId, action: "update", entity: "mail_shared_mailboxes", entityId: input.mailboxId, detail: `${who} ${allowed ? "given" : "lost"} access to ${address}` });
    return allowed ? `${who} can use ${address}.` : `${who} can no longer use ${address} here.`;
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
