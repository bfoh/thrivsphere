/** A message carried from the Lark sign-in back to Mail settings, sealed, for one minute. */
export const NOTICE_COOKIE = "ts_mail_notice";
export type MailNotice = { tone: "ok" | "warn" | "danger"; message: string };
