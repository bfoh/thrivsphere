import { randomUUID } from "node:crypto";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import type { getDb } from "@/db/client";
import { mailConnections } from "@/db/schema/mail";
import type { LarkConfig } from "./config";
import { open, seal } from "./encryption";
import { MailError } from "./errors";
import { refreshTokens, type TokenSet } from "./lark-oauth";

/**
 * Keeps each person's Lark sign-in alive.
 *
 * Lark's refresh token works once and is replaced each time, so two requests
 * renewing at the same moment would end the connection. One takes a short
 * lease on the row and renews; the others wait for the new token to appear.
 */
export type Db = ReturnType<typeof getDb>;
export type Connection = typeof mailConnections.$inferSelect;

/** Renew a little early, so a token never runs out part way through a request. */
const EARLY_MS = 3 * 60_000;
const LEASE_SECONDS = 30;
const WAIT_MS = 250;
const WAIT_TRIES = 72;

const context = (userId: string, kind: "access" | "refresh") => `lark:${kind}:${userId}`;

export function sealTokens(userId: string, t: TokenSet) {
  return {
    accessToken: seal(t.accessToken, context(userId, "access")),
    refreshToken: seal(t.refreshToken, context(userId, "refresh")),
    accessExpiresAt: t.accessExpiresAt,
    refreshExpiresAt: t.refreshExpiresAt,
    scopes: t.scopes,
  };
}

const RECONNECT = "Your Lark sign-in has ended. Please reconnect.";

export async function findConnection(db: Db, userId: string): Promise<Connection | null> {
  const [row] = await db.select().from(mailConnections).where(eq(mailConnections.userId, userId)).limit(1);
  return row ?? null;
}

async function markEnded(db: Db, c: Connection, reason: string): Promise<void> {
  await db
    .update(mailConnections)
    .set({ status: "needs_reconnect", statusReason: reason, leaseId: null, leaseUntil: null })
    .where(and(eq(mailConnections.userId, c.userId), eq(mailConnections.tokenVersion, c.tokenVersion)));
}

export type Deps = { config: LarkConfig; fetcher?: typeof fetch; now?: () => Date; sleep?: (ms: number) => Promise<void> };

export async function refreshConnection(db: Db, start: Connection, deps: Deps): Promise<Connection> {
  const now = deps.now ?? (() => new Date());
  const sleep = deps.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let i = 0; i < WAIT_TRIES; i++) {
    const leaseId = randomUUID();
    // The lease is judged by the database's clock, which every instance shares.
    const [mine] = await db
      .update(mailConnections)
      .set({ leaseId, leaseUntil: sql`now() + make_interval(secs => ${LEASE_SECONDS})` })
      .where(
        and(
          eq(mailConnections.userId, start.userId),
          eq(mailConnections.tokenVersion, start.tokenVersion),
          eq(mailConnections.status, "active"),
          or(isNull(mailConnections.leaseUntil), lt(mailConnections.leaseUntil, sql`now()`))
        )
      )
      .returning();
    if (mine) return renew(db, mine, leaseId, deps, now());

    const latest = await findConnection(db, start.userId);
    if (!latest) throw new MailError("not_connected", "Connect your Lark Mail account first.");
    if (latest.status !== "active") throw new MailError("reconnect", RECONNECT);
    if (latest.tokenVersion !== start.tokenVersion) return latest;
    await sleep(WAIT_MS);
  }
  throw new MailError("unavailable", "Your Lark sign-in is being renewed. Please try again in a moment.");
}

async function renew(db: Db, c: Connection, leaseId: string, deps: Deps, now: Date): Promise<Connection> {
  const release = () =>
    db.update(mailConnections).set({ leaseId: null, leaseUntil: null }).where(and(eq(mailConnections.userId, c.userId), eq(mailConnections.leaseId, leaseId)));

  const refreshToken = open(c.refreshToken, context(c.userId, "refresh"));
  if (!refreshToken) {
    // The encryption key was changed, or the value was tampered with.
    await markEnded(db, c, "stored sign-in could not be read");
    throw new MailError("reconnect", RECONNECT);
  }
  if (c.refreshExpiresAt <= now) {
    await markEnded(db, c, "sign-in expired");
    throw new MailError("reconnect", RECONNECT);
  }

  let tokens: TokenSet;
  try {
    tokens = await refreshTokens(deps.config, refreshToken, deps.fetcher, now);
  } catch (err) {
    if (err instanceof MailError && err.code === "reconnect") await markEnded(db, c, `Lark code ${err.larkCode ?? "unknown"}`);
    else await release();
    throw err;
  }

  // The old refresh token is spent now, so losing this write would end the
  // connection: try more than once. The lease is what makes it ours to write.
  let failure: unknown;
  for (let i = 0; i < 3; i++) {
    try {
      const [saved] = await db
        .update(mailConnections)
        .set({
          ...sealTokens(c.userId, tokens),
          scopes: tokens.scopes || c.scopes,
          tokenVersion: c.tokenVersion + 1,
          leaseId: null,
          leaseUntil: null,
          refreshedAt: now,
          statusReason: null,
        })
        .where(and(eq(mailConnections.userId, c.userId), eq(mailConnections.tokenVersion, c.tokenVersion)))
        .returning();
      // No row: disconnected or reconnected while we were asking.
      if (!saved) throw new MailError("not_connected", "Connect your Lark Mail account first.");
      return saved;
    } catch (err) {
      if (err instanceof MailError) throw err;
      failure = err;
    }
  }
  throw failure;
}

/** A supplier of working tokens for one person, for one request. */
export function tokenSource(db: Db, first: Connection, deps: Deps): (refused: boolean) => Promise<string> {
  let current = first;
  const now = deps.now ?? (() => new Date());
  return async (refused) => {
    if (current.status !== "active") throw new MailError("reconnect", RECONNECT);
    if (refused) {
      // Someone else may have renewed it since we read it.
      const latest = await findConnection(db, current.userId);
      if (!latest) throw new MailError("not_connected", "Connect your Lark Mail account first.");
      current = latest.tokenVersion !== current.tokenVersion ? latest : await refreshConnection(db, latest, deps);
    } else if (current.accessExpiresAt.getTime() - EARLY_MS <= now().getTime()) {
      current = await refreshConnection(db, current, deps);
    }
    const token = open(current.accessToken, context(current.userId, "access"));
    if (!token) {
      await markEnded(db, current, "stored sign-in could not be read");
      throw new MailError("reconnect", RECONNECT);
    }
    return token;
  };
}
