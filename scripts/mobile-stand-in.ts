import "../src/lib/mobile/testing/swap";
import { createServer } from "node:http";
import { eq } from "drizzle-orm";
import { answer } from "../src/lib/mobile/testing/call";
import { appWorld, stock } from "../src/lib/mobile/testing/world";

/**
 * A pretend thrivsphere.org for the phone app, on this computer only.
 *
 *   npx tsx scripts/mobile-stand-in.ts
 *
 * It answers with the website's own route files, over an empty database in
 * memory with made-up people in it (cara, dan and nia are clients, hazel and
 * rowan are staff, sol's account is closed). It never reads .env.local, so it
 * can't touch production. Everything is gone when it stops.
 *
 * For calls, run LiveKit's own server with `livekit-server --dev`.
 */
process.env.LIVEKIT_URL = "ws://localhost:7880";
process.env.LIVEKIT_API_KEY = "devkey";
process.env.LIVEKIT_API_SECRET = "secret";

const PORT = 4400;
process.env.STAND_IN_CHECKOUT = `http://localhost:${PORT}/stand-in/checkout/`;

/** In place of Stripe's page and /app/paid: the two ways back to the app. */
const CHECKOUT = `<meta name="viewport" content="width=device-width"><h1>Pretend Stripe</h1><p>No money changes hands.</p>
<h2><a href="thrivesphere://payment?result=paid&booking=1">Pay</a></h2><h2><a href="thrivesphere://payment?result=cancelled&booking=1">Cancel</a></h2>`;

/** In place of Expo: says what would have reached a phone, and sends nothing. */
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
  if (!String(url).startsWith("https://exp.host/")) return realFetch(url, init);
  const sent = JSON.parse(String(init?.body));
  console.log("PHONE", JSON.stringify(sent));
  return Response.json({ data: Array.isArray(sent) ? sent.map((_: unknown, i: number) => ({ status: "ok", id: `pretend-${Date.now()}-${i}` })) : {} });
}) as typeof fetch;

async function main() {
  const w = await appWorld();
  await stock(w);
  await w.book(w.hazel.id, w.cara.id, 5);
  await w.book(w.hazel.id, w.cara.id, 7 * 24 * 60);
  await w.book(w.rowan.id, w.dan.id, 5);
  await w.book(w.hazel.id, w.dan.id, -26 * 60);
  await w.db.insert(w.schema.enquiries).values([
    { reference: "TS-AAAAAA", name: "Made Up", email: "made.up@elsewhere.test", message: "Pretend enquiry" },
    { reference: "TS-BBBBBB", category: "callback", name: "Pretend Caller", email: "caller@elsewhere.test", phone: "07700 900123", preferredTimes: "After six", confirmedAdult: true },
  ]);
  await w.db.insert(w.schema.riskFlags).values({ clientId: w.dan.id, summary: "Made up", raisedBy: w.hazel.id });
  await w.db
    .update(w.schema.clients)
    .set({ phone: "+44 7700 900111", emergencyContactStatus: "provided", emergencyContactName: "Made Up Friend", emergencyContactRelationship: "Friend", emergencyContactPhone: "+44 7700 900456", emergencyContactMethod: "phone", emergencyContactInformed: true })
    .where(eq(w.schema.clients.id, w.cara.id));
  // Rowan can change everyone's hours.
  await w.db.update(w.schema.users).set({ role: "admin" }).where(eq(w.schema.users.id, w.rowan.id));

  createServer(async (req, res) => {
    if (req.url?.startsWith("/stand-in/checkout/")) return void res.writeHead(200, { "Content-Type": "text/html" }).end(CHECKOUT);
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const body = Buffer.concat(chunks);
    const out = await answer(new Request(`http://localhost:${PORT}${req.url}`, { method: req.method, headers, body: body.length ? body : undefined }));
    console.log(`${req.method} ${req.url} ${out.status}`);
    res.writeHead(out.status, Object.fromEntries(out.headers)).end(Buffer.from(await out.arrayBuffer()));
  }).listen(PORT, "127.0.0.1", () => console.log(`Pretend website on http://localhost:${PORT}`));
}

void main();
