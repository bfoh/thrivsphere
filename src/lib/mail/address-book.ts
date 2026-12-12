import { and, eq } from "drizzle-orm";
import { mailAddressBooks } from "@/db/schema/mail";
import { open, seal } from "./encryption";
import { isAddress, type Person } from "./recipients";
import type { Db } from "./token-manager";

/**
 * Who each mailbox has written to, so addresses can be suggested. Addresses
 * and names only, kept encrypted as one list per mailbox: nothing about what
 * was written, and nothing anyone can search outside the mail pages.
 */
export type Contact = Person & {
  /** When they were last written to, in milliseconds. */
  at: number;
  /** When someone took them off the list. They come back if written to again. */
  hidden?: number;
};

const KEEP = 1_000;
const context = (address: string) => `mail:people:${address}`;

export type Book = { contacts: Contact[]; loadedAt: Date | null };

async function read(db: Db, address: string): Promise<(Book & { version: number }) | null> {
  const [row] = await db.select().from(mailAddressBooks).where(eq(mailAddressBooks.address, address)).limit(1);
  if (!row) return null;
  const text = open(row.contacts, context(address));
  // Sealed with an older key: start again from Sent.
  return text === null ? { contacts: [], loadedAt: null, version: row.version } : { contacts: JSON.parse(text) as Contact[], loadedAt: row.loadedAt, version: row.version };
}

export const readBook = async (db: Db, address: string): Promise<Book> => (await read(db, address)) ?? { contacts: [], loadedAt: null };

/** Two people can send from info@ at once, so a change only lands on the list it was made from. */
async function change(db: Db, address: string, edit: (contacts: Contact[]) => Contact[], loadedAt?: Date): Promise<Book> {
  for (let i = 0; i < 5; i++) {
    const now = await read(db, address);
    const contacts = edit(now?.contacts ?? []).sort((a, b) => b.at - a.at).slice(0, KEEP);
    const values = { contacts: seal(JSON.stringify(contacts), context(address)), loadedAt: loadedAt ?? now?.loadedAt ?? null, version: (now?.version ?? 0) + 1 };
    const saved = now
      ? await db.update(mailAddressBooks).set(values).where(and(eq(mailAddressBooks.address, address), eq(mailAddressBooks.version, now.version))).returning({ v: mailAddressBooks.version })
      : await db.insert(mailAddressBooks).values({ address, ...values }).onConflictDoNothing().returning({ v: mailAddressBooks.version });
    if (saved.length > 0) return { contacts, loadedAt: values.loadedAt };
  }
  return readBook(db, address);
}

export function remember(db: Db, address: string, written: Contact[], loadedAt?: Date): Promise<Book> {
  return change(
    db,
    address,
    (contacts) => {
      const all = new Map(contacts.map((c) => [c.address, c]));
      for (const w of written) {
        const to = w.address.trim().toLowerCase();
        if (!isAddress(to)) continue;
        const was = all.get(to);
        const name = w.name.trim().toLowerCase() === to ? "" : w.name.trim().slice(0, 100);
        all.set(to, { address: to, name: (w.at >= (was?.at ?? 0) && name) || was?.name || name, at: Math.max(w.at, was?.at ?? 0), ...(was?.hidden ? { hidden: was.hidden } : {}) });
      }
      return [...all.values()];
    },
    loadedAt
  );
}

export async function hide(db: Db, address: string, person: string, at: number): Promise<void> {
  const { contacts } = await readBook(db, address);
  if (contacts.some((c) => c.address === person)) await change(db, address, (list) => list.map((c) => (c.address === person ? { ...c, hidden: at } : c)));
}

/** Several mailboxes' lists as one, most recently written to first. */
export function together(books: Contact[][], without: Set<string>): Person[] {
  const all = new Map<string, Contact>();
  for (const c of books.flat()) {
    if (without.has(c.address) || (c.hidden ?? 0) >= c.at) continue;
    const was = all.get(c.address);
    if (!was || c.at > was.at) all.set(c.address, { ...c, name: c.name || was?.name || "" });
    else if (!was.name) was.name = c.name;
  }
  return [...all.values()].sort((a, b) => b.at - a.at).map(({ address, name }) => ({ address, name }));
}
