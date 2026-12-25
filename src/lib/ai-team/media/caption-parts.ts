/** The parts and lengths of the words to post with a video. On their own, so that a page in the browser can use them without the checks behind them (captions.ts). */
export const CAPTION = {
  /**
   * Characters in one caption, hashtags included. Our own limit, set for a reader: the first line
   * is often all that shows. It is well inside what the team's notes record for each platform.
   */
  most: 1000,
  /** YouTube's limit on a title. */
  title: 100,
  hashtags: 5,
} as const;

export const PLATFORMS = [
  { key: "instagram", label: "Instagram" },
  { key: "facebook", label: "Facebook" },
  { key: "tiktok", label: "TikTok" },
  { key: "youtubeTitle", label: "YouTube title" },
  { key: "youtube", label: "YouTube description" },
] as const;
export type CaptionKey = (typeof PLATFORMS)[number]["key"];
export type MediaCaptions = Record<CaptionKey, string>;
