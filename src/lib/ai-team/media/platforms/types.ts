/**
 * What every platform's code looks like to the code that sends (posting.ts). One file per
 * platform, each with one job: put one file and its words on one account.
 *
 * There is none for TikTok, on purpose: a person posts there by hand.
 */

export const POST_PLATFORMS = ["instagram", "facebook", "youtube", "tiktok"] as const;
export type PostPlatform = (typeof POST_PLATFORMS)[number];
export type SendingPlatform = Exclude<PostPlatform, "tiktok">;
export const PLATFORM_NAME: Record<PostPlatform, string> = { instagram: "Instagram", facebook: "Facebook", youtube: "YouTube", tiktok: "TikTok" };

export const VISIBILITIES = ["private", "unlisted", "public"] as const;
export type Visibility = (typeof VISIBILITIES)[number];

export type Outgoing = {
  bytes: Buffer;
  caption: string;
  /** YouTube only. */
  title: string | null;
  visibility: Visibility | null;
  /** Tell the platform that the voice was made by AI. */
  aiLabel: boolean;
};

export type Http = (url: string, init: RequestInit) => Promise<Response>;

export type SendTools = {
  http: Http;
  sleep: (ms: number) => Promise<void>;
  /** The time in milliseconds, for keeping to `until`. */
  clock: () => number;
  /** The last moment to begin the step that makes the post public. */
  until: number;
  /** Asked just before that step. False: everything was stopped while the file was on its way. */
  goOn: () => Promise<boolean>;
};

export type Posted = { remoteId: string | null; url: string | null };

export type Adapter = {
  /** The account it posts to, by the platform's own id. An approval is for one account. */
  account: string;
  send: (out: Outgoing, tools: SendTools) => Promise<Posted>;
};

/**
 * A send that did not end with a post. `not_posted`: the platform was never asked to publish, or
 * said no, so it is safe to try again. `stopped`: we held it back. `unsure`: the platform was
 * asked to publish and we did not get a clear answer, so nobody may send it again until a person
 * has looked.
 */
export class PostError extends Error {
  constructor(
    readonly kind: "not_posted" | "stopped" | "unsure",
    message: string
  ) {
    super(message);
    this.name = "PostError";
  }
}
