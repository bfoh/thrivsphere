import { isAddress } from "./recipients";
import { z } from "zod";
import { ASSISTANT } from "./assistant/config";
import { MailError } from "./errors";
import { MAIL_ACTIONS } from "./types";

/** What the browser may send to the mail endpoints. Anything else is refused. */

const larkId = z.string().min(1).max(300).regex(/^[\w.=+:@/-]+$/);
export const pageToken = z.string().min(1).max(2_000).optional();

export const listQuery = z.object({
  folder: larkId.default("INBOX"),
  unread: z.enum(["1"]).optional(),
  page: pageToken,
});

const words = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || undefined)
    .optional();
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => !Number.isNaN(Date.parse(v)))
  .optional();

/** Sent in the body, not the address, so what someone looked for isn't left in logs. */
export const personBody = z.object({ address: z.string().trim().toLowerCase().max(254).refine(isAddress) });

export const searchBody = z.object({
  /** Every email to or from this address. */
  person: z.string().trim().toLowerCase().max(254).refine(isAddress).optional(),
  text: z.string().trim().max(200).default(""),
  from: words(200),
  to: words(200),
  subject: words(200),
  folder: words(200),
  hasAttachment: z.boolean().optional(),
  unread: z.boolean().optional(),
  after: day,
  before: day,
  page: pageToken,
});

export const modifyBody = z.object({
  ids: z.array(larkId).min(1).max(100),
  threadIds: z.array(larkId).max(100).default([]),
  action: z.enum(MAIL_ACTIONS),
  folder: larkId.optional(),
  /** How many of these were unread in the inbox, for the badge. */
  inboxUnread: z.number().int().min(0).max(100).default(0),
});

export const threadQuery = z.object({ message: larkId, folder: larkId.default("INBOX") });
export const assistantReplyBody = z.object({ threadId: larkId, messageId: larkId, folder: larkId.default("INBOX"), instruction: z.string().trim().min(2).max(ASSISTANT.instruction) });
export const claimBody = z.object({ claimed: z.boolean() });
export const inlineQuery = z.object({ ids: z.string().max(7_000).transform((v) => v.split(",")).pipe(z.array(larkId).min(1).max(20)) });
export const uploadBody = z.object({ filename: z.string().min(1).max(500), contentType: z.string().max(200).default(""), bytes: z.number().int().positive() });
export const partQuery = z.object({ part: z.coerce.number().int().min(0).max(50) });

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const r = schema.safeParse(value);
  if (!r.success) throw new MailError("invalid", "That request wasn't understood. Please refresh and try again.");
  return r.data;
}

export const parseId = (value: string) => parse(larkId, value);

export const query = (request: Request) => Object.fromEntries(new URL(request.url).searchParams);

export async function readBody<T extends z.ZodType>(request: Request, schema: T): Promise<z.output<T>> {
  let value: unknown;
  try {
    value = await request.json();
  } catch {
    throw new MailError("invalid", "That request didn't arrive. Please try again.");
  }
  return parse(schema, value);
}
