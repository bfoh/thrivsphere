/**
 * The email assistant's switch and limits.
 *
 * It is off unless both variables are set, and off means the pages do not show it and its
 * endpoints answer as if they did not exist. Emails hold clients' private details, so it stays off
 * on the live site until the owner has decided, the data protection assessment is done and the
 * privacy notice says so. See docs/email-assistant.md.
 *
 * It has a key of its own, so that its work can sit in a workspace with its own rules on keeping
 * data, and can be stopped without stopping anything else.
 */
export const ASSISTANT_KEY = "MAIL_ASSISTANT_ANTHROPIC_API_KEY";

export function assistantKey(env: Record<string, string | undefined> = process.env): string | null {
  return env.MAIL_ASSISTANT === "on" && env[ASSISTANT_KEY] ? env[ASSISTANT_KEY]! : null;
}

export const ASSISTANT = {
  /** Not a model that obliges its maker to keep what it is sent for 30 days. */
  model: "claude-opus-5-5",
  /** US dollars a month. */
  monthlyUsd: 10,
  /** Characters of one email it is given, and of a whole conversation. */
  perEmail: 6_000,
  perConversation: 30_000,
  instruction: 1_500,
} as const;
