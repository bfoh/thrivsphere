import { ENV } from "../../config";
import { facebook } from "./facebook";
import { instagram } from "./instagram";
import { POST_PLATFORMS, type Adapter, type PostPlatform, type SendingPlatform } from "./types";
import { youtube } from "./youtube";

export type Platforms = {
  /** The platforms switched on, in a fixed order. Empty: posting is off. */
  on: PostPlatform[];
  /** The code for each platform that is switched on and has its sign-in. Never one for TikTok: a person posts there. */
  adapters: Partial<Record<SendingPlatform, Adapter>>;
};

export const POSTING_OFF: Platforms = { on: [], adapters: {} };

/** The platforms MEDIA_POSTING names. A name it does not know is left out. */
export function platformsOn(value: string | undefined): PostPlatform[] {
  const named = new Set((value ?? "").toLowerCase().split(",").map((p) => p.trim()));
  return POST_PLATFORMS.filter((p) => named.has(p));
}

/** What is switched on and set up on this server. A sign-in for a platform that is off is not even read. */
export function platformsFromEnv(env: Record<string, string | undefined> = process.env): Platforms {
  const on = platformsOn(env[ENV.posting]);
  const all = (...names: (keyof typeof ENV)[]) => {
    const values = names.map((n) => env[ENV[n]]?.trim() ?? "");
    return values.every(Boolean) ? values : null;
  };
  const adapters: Platforms["adapters"] = {};
  if (on.includes("instagram")) {
    const v = all("instagramUserId", "metaPageToken");
    if (v) adapters.instagram = instagram({ userId: v[0], token: v[1] });
  }
  if (on.includes("facebook")) {
    const v = all("metaPageId", "metaPageToken");
    if (v) adapters.facebook = facebook({ pageId: v[0], token: v[1] });
  }
  if (on.includes("youtube")) {
    const v = all("youtubeChannelId", "youtubeClientId", "youtubeClientSecret", "youtubeRefreshToken");
    if (v) adapters.youtube = youtube({ channelId: v[0], clientId: v[1], clientSecret: v[2], refreshToken: v[3] });
  }
  return { on, adapters };
}
