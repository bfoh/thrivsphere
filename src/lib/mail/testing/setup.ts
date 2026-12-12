import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@/db/schema";
import type { Actor, Role } from "@/lib/authz";
import { completeConnection } from "../accounts";
import type { LarkConfig } from "../config";
import { exchangeCode, newPkce } from "../lark-oauth";
import { MailService } from "../service";
import type { Db } from "../token-manager";
import type { FileStore } from "../uploads";
import { FakeLark } from "./fake-lark";

let ready: Promise<PGlite> | null = null;

/** A real Postgres in memory, built by running this project's own migrations in order. Emptied each time. */
export async function testDb(): Promise<Db> {
  const pg = await (ready ??= build());
  await pg.exec("truncate table users, mail_shared_mailboxes, mail_mailbox_state, mail_drafts, mail_address_books, mail_api_usage cascade");
  return drizzle(pg, { schema }) as unknown as Db;
}

async function build(): Promise<PGlite> {
  const pg = await PGlite.create({ extensions: { btree_gist } });
  const dir = join(process.cwd(), "drizzle");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    for (const statement of readFileSync(join(dir, file), "utf8").split("--> statement-breakpoint")) {
      if (!statement.trim()) continue;
      await pg.exec(statement).catch((err: { code?: string }) => {
        // Some older ones change the live price list, and stop themselves when it isn't there (P0001).
        if (err.code !== "P0001") throw err;
      });
    }
  }
  return pg;
}

export const config: LarkConfig = { appId: "cli_test", appSecret: "secret_test", redirectUri: "https://thrivsphere.org/api/lark/callback", mailDomain: "thrivsphere.org" };

export function memoryFiles(): FileStore & { map: Map<string, Buffer> } {
  const map = new Map<string, Buffer>();
  return {
    map,
    put: async (p, c) => void map.set(p, c),
    get: async (p) => map.get(p) ?? null,
    remove: async (paths) => paths.forEach((p) => map.delete(p)),
  };
}

export async function world() {
  process.env.MAIL_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  const db = await testDb();
  const lark = new FakeLark();
  const files = memoryFiles();
  const clock = { now: new Date("2026-12-12T10:00:00Z") };
  const audits: { action: string; entityId: string | null; detail: string }[] = [];
  const ctx = { db, config, fetcher: lark.fetch, now: () => clock.now, sleep: async () => {} };

  const staff = async (name: string, role: Role = "practitioner", status: Actor["status"] = "active"): Promise<Actor> => {
    const [row] = await db.insert(schema.users).values({ authId: `auth-${name}`, email: `${name}@elsewhere.test`, displayName: name, role, status }).returning();
    return { userId: row.id, role, status };
  };
  const connect = async (actor: Actor, address: string) => {
    const { verifier, challenge } = newPkce();
    return completeConnection(ctx, actor, await exchangeCode(config, { code: lark.code(address, challenge), verifier }, lark.fetch, clock.now));
  };
  const as = (actor: Actor) => new MailService({ ...ctx, files, audit: async (e) => void audits.push(e) }, actor);
  return { db, lark, files, clock, ctx, staff, connect, as, audits, schema };
}
