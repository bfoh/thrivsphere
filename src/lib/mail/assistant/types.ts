/** What the summary page is given. Every conversation it covers is in the list, whatever the assistant made of it. */
export type SummaryItem = {
  threadId: string;
  messageId: string;
  from: string;
  subject: string;
  date: string | null;
  unread: boolean;
  emails: number;
  /** "yourself": to be read by a person, with no summary. "missed": the assistant left it out. */
  kind: "reply" | "information" | "yourself" | "missed";
  summary: string;
  /** The email's own words, for one to be read by a person. */
  text: string;
  /** Only the first part of a long email was read. */
  shortened: boolean;
};
export type InboxSummary = { items: SummaryItem[]; more: boolean; problem: string | null };
export type DraftedReply = { html: string; notice: string };
