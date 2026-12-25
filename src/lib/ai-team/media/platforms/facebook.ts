import { beforePublishing, clearNo, object, reason, text } from "./http";
import { LOOK_MS, graph } from "./meta";
import { PostError, type Adapter } from "./types";

/**
 * A Reel on the business's Facebook Page: start, send the file, finish with the words. Facebook
 * prepares the video after "finish" and then publishes it by itself, so from that step on only
 * Facebook can say whether it is out, and it is asked until it does.
 */
export function facebook(o: { pageId: string; token: string }): Adapter {
  return {
    account: o.pageId,
    async send(out, tools) {
      const api = graph(tools.http, o.token);
      const not = (why: string) => new PostError("not_posted", `Facebook did not take the video: ${why}. Nothing was posted.`);

      const started = await api.post(`${o.pageId}/video_reels`, { upload_phase: "start" });
      const id = text(started?.body.video_id);
      if (!started?.ok || !id) throw not(reason(started, [o.token]));
      const sent = await api.upload(text(started.body.upload_url), out.bytes);
      if (!sent?.ok || sent.body.success !== true) throw not(reason(sent, [o.token]));

      await beforePublishing(tools, "Facebook");
      const finished = await api.post(`${o.pageId}/video_reels`, { upload_phase: "finish", video_id: id, video_state: "PUBLISHED", description: out.caption, is_ai_generated: out.aiLabel });
      if (clearNo(finished)) throw not(reason(finished, [o.token]));

      for (;;) {
        const status = object((await api.get(`${id}?fields=status`))?.body.status);
        const publishing = object(status.publishing_phase);
        if (publishing.publish_status === "published") break;
        if ([status.video_status, object(status.processing_phase).status, publishing.status, publishing.publish_status].includes("error")) throw not("it could not prepare the file");
        if (tools.clock() + LOOK_MS > tools.until) throw new PostError("unsure", "Facebook took the video and had not finished preparing it when we stopped looking. It may appear by itself.");
        await tools.sleep(LOOK_MS);
      }
      // The guide to Reels does not say how the public address is read, so a missing one is not a fault.
      const link = text((await api.get(`${id}?fields=permalink_url`))?.body.permalink_url);
      return { remoteId: id, url: link?.startsWith("/") ? `https://www.facebook.com${link}` : link };
    },
  };
}
