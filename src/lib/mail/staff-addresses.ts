import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { mailConnections, mailSharedMailboxes } from "@/db/schema/mail";
import { addressAt, asApp, tidyName, type Ctx } from "./accounts";
import { MailError } from "./errors";
import type { LarkPerson } from "./lark-admin";
import { isAddress } from "./recipients";

/**
 * Business addresses for members of staff, made in Lark. Founder only: the
 * actions check that before calling anything here. It can add a person, or
 * give an address to someone who has none. It never changes or takes away an
 * address, and never removes a person; that stays in the Lark Admin Console.
 */
export type StaffAddress = { id: string; name: string; address: string | null; joined: boolean };

const view = (p: LarkPerson): StaffAddress => ({ id: p.id, name: p.name || p.address || "No name", address: p.address, joined: p.joined });

export const staffAddresses = (ctx: Ctx): Promise<StaffAddress[]> =>
  asApp(ctx, async (admin) => (await admin.people()).map(view).sort((a, b) => a.name.localeCompare(b.name, "en-GB")));

/** An address nobody here is using. Lark checks its own side. */
async function freeAddress(ctx: Ctx, localPart: string): Promise<string> {
  const address = addressAt(ctx, localPart);
  const [[shared], [person]] = await Promise.all([
    ctx.db.select({ id: mailSharedMailboxes.id }).from(mailSharedMailboxes).where(eq(mailSharedMailboxes.address, address)).limit(1),
    ctx.db.select({ id: mailConnections.userId }).from(mailConnections).where(eq(mailConnections.address, address)).limit(1),
  ]);
  if (shared) throw new MailError("duplicate", `${address} is a shared mailbox. Choose a different address.`);
  if (person) throw new MailError("duplicate", `${address} is already someone's mailbox. Choose a different address.`);
  return address;
}

/** Adds someone new to the business in Lark. Lark emails them an invitation, and they choose their own password. */
export async function addStaffAddress(ctx: Ctx, input: { name: string; email: string; localPart: string }): Promise<{ address: string; name: string; email: string }> {
  const name = tidyName(input.name, "Type the person's name.").slice(0, 64);
  const email = input.email.trim().toLowerCase();
  if (!isAddress(email)) throw new MailError("invalid", "Check their own email address. Lark sends the invitation there.");
  if (email.endsWith(`@${ctx.config.mailDomain}`)) throw new MailError("invalid", "Use an email address they already have. Lark sends the invitation there.");
  const address = await freeAddress(ctx, input.localPart);
  await asApp(ctx, (admin) => admin.addPerson({ name, email, address, once: randomUUID() }));
  return { address, name, email };
}

/** Gives an address to someone who is in Lark without one. */
export async function giveStaffAddress(ctx: Ctx, input: { personId: string; localPart: string }): Promise<{ address: string; name: string }> {
  const address = await freeAddress(ctx, input.localPart);
  return asApp(ctx, async (admin) => {
    // Asked again now, so an address someone already has is never written over.
    const person = (await admin.people()).find((p) => p.id === input.personId);
    if (!person) throw new MailError("not_found", "That person isn't in Lark any more. Show the list again.");
    if (person.address) throw new MailError("duplicate", `${view(person).name} already has ${person.address}.`);
    await admin.giveAddress(person.id, address);
    return { address, name: view(person).name };
  });
}
