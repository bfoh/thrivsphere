import * as nodeModule from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Lets the website's real route files run outside Next, for the tests and for
 * scripts/mobile-stand-in.ts. Import this first.
 *
 * Only the edges are replaced: who Clerk says is signed in, the request's
 * headers, Stripe, deleting a sign-in, the file store, and the database, which is an empty one in
 * memory. Every check, rule
 * and query between them is the real thing. Nothing here can reach production.
 */
const here = (f: string) => pathToFileURL(join(process.cwd(), "src/lib/mobile/testing", f)).href;
const SWAPS: Record<string, string> = {
  "server-only": pathToFileURL(join(process.cwd(), "node_modules/server-only/empty.js")).href,
  "next/headers": here("next-headers.ts"),
  "next/cache": here("next-cache.ts"),
  "@vercel/blob": here("blob.ts"),
  "@/lib/stripe": here("stripe.ts"),
  "@/lib/clerk-admin": here("clerk-admin.ts"),
  "@clerk/nextjs/server": here("clerk.ts"),
  "@/db": here("db.ts"),
};

process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString("base64");

type Resolve = (specifier: string, context: unknown, next: (specifier: string, context: unknown) => object) => object;
// In Node since 22.15; the type package here is older.
const { registerHooks } = nodeModule as unknown as { registerHooks: (hooks: { resolve: Resolve }) => void };

registerHooks({
  resolve(specifier, context, next) {
    const url = SWAPS[specifier];
    return url ? { url, shortCircuit: true } : next(specifier, context);
  },
});
