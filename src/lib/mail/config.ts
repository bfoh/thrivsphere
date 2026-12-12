/**
 * Settings for the Lark Mail connection, all from the server's environment.
 * Nothing here may ever be a NEXT_PUBLIC_ variable. See .env.example.
 */
export type LarkConfig = {
  appId: string;
  appSecret: string;
  redirectUri: string;
  /** Only mailboxes at this domain can be connected. */
  mailDomain: string;
};

export const REQUIRED_VARIABLES = ["LARK_APP_ID", "LARK_APP_SECRET", "LARK_REDIRECT_URI", "MAIL_ENCRYPTION_KEY"] as const;

const DEFAULT_DOMAIN = "thrivsphere.org";

/** The variables still to be set. Names only, never values. */
export function missingVariables(env: NodeJS.ProcessEnv = process.env): string[] {
  return REQUIRED_VARIABLES.filter((name) => !env[name]?.trim());
}

/** Null until the app's details are set, so the page can say so instead of failing. */
export function larkConfig(env: NodeJS.ProcessEnv = process.env): LarkConfig | null {
  if (missingVariables(env).length > 0) return null;
  return {
    appId: env.LARK_APP_ID!.trim(),
    appSecret: env.LARK_APP_SECRET!.trim(),
    redirectUri: env.LARK_REDIRECT_URI!.trim(),
    mailDomain: (env.LARK_MAIL_DOMAIN?.trim() || DEFAULT_DOMAIN).toLowerCase(),
  };
}

/** Both are needed for new-mail events. Without them the page checks on a timer instead. */
export function webhookConfig(env: NodeJS.ProcessEnv = process.env): { verificationToken: string; encryptKey: string } | null {
  const verificationToken = env.LARK_WEBHOOK_VERIFICATION_TOKEN?.trim();
  const encryptKey = env.LARK_WEBHOOK_ENCRYPT_KEY?.trim();
  return verificationToken && encryptKey ? { verificationToken, encryptKey } : null;
}

/**
 * Lark's free Starter plan allows 10,000 calls a month across the whole
 * organisation; paid plans have no limit. Set LARK_MONTHLY_CALL_LIMIT=0 after
 * an upgrade.
 */
export function monthlyCallLimit(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.LARK_MONTHLY_CALL_LIMIT?.trim();
  if (!raw) return 10_000;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : 10_000;
}

/**
 * What the app asks each person for. Read, change and send their mail; list
 * folders; be told about new mail; stay connected.
 */
export const LARK_SCOPES = [
  "mail:user_mailbox:readonly",
  "mail:user_mailbox.message:readonly",
  "mail:user_mailbox.message.subject:read",
  "mail:user_mailbox.message.address:read",
  "mail:user_mailbox.message.body:read",
  "mail:user_mailbox.message:modify",
  "mail:user_mailbox.message:send",
  "mail:user_mailbox.folder:read",
  "mail:event",
  "mail:user_mailbox.event.mail_address:read",
  "offline_access",
];
