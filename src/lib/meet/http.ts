import { z } from "zod";
import { SIGNAL_KINDS } from "./direct";
import { MeetError } from "./service";

/** The answer for anything that went wrong: our own words, or none. Never the error itself. */
export function failure(err: unknown): Response {
  if (err instanceof MeetError) return Response.json({ error: err.message }, { status: err.status, headers: { "Cache-Control": "no-store" } });
  console.error("[meet] request failed", err instanceof Error ? `${err.name} ${(err as { code?: string }).code ?? ""}` : "error");
  return Response.json({ error: "Something went wrong. Please try again." }, { status: 500, headers: { "Cache-Control": "no-store" } });
}

const id = z.string().uuid();
const source = z.enum(["mic", "camera"]);
/** A family and whether it's a phone, so that a fault with one browser shows. */
const browser = z.string().regex(/^(chrome|safari|firefox|edge|samsung|other)( phone)?$/);
const measure = (max: number) => z.number().finite().min(0).max(max).optional();

/** Every request the meeting page can make, and exactly what each may carry. */
export const REQUESTS = {
  claim: z.object({ token: z.string().min(20).max(100) }),
  enter: z.object({}),
  pass: z.object({}),
  backup: z.object({}),
  leave: z.object({}),
  hand: z.object({ up: z.boolean() }),
  checkin: z.object({ privateSpace: z.enum(["yes", "partly", "no"]).nullable(), text: z.string().max(1000) }),
  feedback: z.object({ rating: z.number().int().min(1).max(5), issues: z.array(z.enum(["sound", "picture", "joining", "dropped", "screen", "other"])).max(6), comment: z.string().max(500) }),
  /** A direct call's regular question, with anything for the other browser. */
  sync: z.object({
    connection: id,
    after: z.number().int().min(0),
    send: z.array(z.object({ to: id, kind: z.enum(SIGNAL_KINDS), body: z.string().max(60_000) })).max(40),
  }),
  ice: z.object({ connection: id }),
  move: z.object({ version: z.number().int().min(0) }),
  trouble: z.object({ stage: z.enum(["join", "lost"]), browser: browser.optional() }),
  report: z.object({
    sid: z.union([z.string().regex(/^PA_[A-Za-z0-9]{4,40}$/), id]),
    left: z.boolean().optional(),
    joinMs: measure(600_000).transform((n) => (n === undefined ? n : Math.round(n))),
    reconnects: measure(10_000).transform((n) => (n === undefined ? n : Math.round(n))),
    reconnectMs: measure(86_400_000).transform((n) => (n === undefined ? n : Math.round(n))),
    packetLoss: measure(100),
    rttMs: measure(60_000).transform((n) => (n === undefined ? n : Math.round(n))),
    receivedMb: measure(50_000),
    sentMb: measure(50_000),
    jitterMs: measure(60_000).transform((n) => (n === undefined ? n : Math.round(n))),
    firstAudioMs: measure(86_400_000).transform((n) => (n === undefined ? n : Math.round(n))),
    firstVideoMs: measure(86_400_000).transform((n) => (n === undefined ? n : Math.round(n))),
    freezes: measure(1_000_000).transform((n) => (n === undefined ? n : Math.round(n))),
    droppedFrames: measure(100_000_000).transform((n) => (n === undefined ? n : Math.round(n))),
    route: z.enum(["direct", "relay"]).optional(),
    browser: browser.optional(),
  }),
  notes: z.object({ text: z.string().max(20_000), version: z.number().int().min(0) }),
  file: z.object({ version: z.number().int().min(0), agreedActions: z.string().max(2000) }),
  host: z.discriminatedUnion("do", [
    z.object({ do: z.literal("admit"), id }),
    z.object({ do: z.literal("reject"), id }),
    z.object({ do: z.literal("remove"), id }),
    z.object({ do: z.literal("mute"), id, source }),
    z.object({ do: z.literal("ask"), id, source }),
    z.object({ do: z.literal("lower_hand"), id }),
    z.object({ do: z.literal("permit"), id: id.optional(), share: z.boolean().optional(), chat: z.boolean().optional() }),
    z.object({ do: z.literal("lock"), on: z.boolean() }),
    z.object({ do: z.literal("invite"), name: z.string().max(200) }),
    z.object({ do: z.literal("uninvite"), id }),
    z.object({ do: z.literal("cohost"), id, on: z.boolean() }),
    z.object({ do: z.literal("extend"), minutes: z.number().int() }),
    z.object({ do: z.literal("end") }),
    z.object({ do: z.literal("reopen") }),
  ]),
} as const;

export type RequestName = keyof typeof REQUESTS;
export type Requests = { [K in RequestName]: z.input<(typeof REQUESTS)[K]> };
export const isRequest = (s: string): s is RequestName => Object.hasOwn(REQUESTS, s);

/** How often one address may make each request in a minute, for one meeting. */
export const PER_MINUTE: Partial<Record<RequestName, number>> = { claim: 10, enter: 30, pass: 30, backup: 10, feedback: 10, checkin: 20, file: 10, notes: 90, hand: 40, host: 120, report: 60, sync: 400, ice: 20, move: 10, trouble: 10 };
