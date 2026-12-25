import { beforePublishing, reason, text } from "./http";
import { LOOK_MS, graph, refused } from "./meta";
import { PostError, type Adapter } from "./types";

/**
 * A Reel on the business's Instagram account: open a container with the words, send the file,
 * wait until Instagram has prepared it, publish it. Until the last step nothing is public.
 */
export function instagram(o: { userId: string; token: string }): Adapter {
  return {
    account: o.userId,
    async send(out, tools) {
      const api = graph(tools.http, o.token);
      const not = (why: string) => new PostError("not_posted", `Instagram did not take the video: ${why}. Nothing was posted.`);

      const opened = await api.post(`${o.userId}/media`, { media_type: "REELS", upload_type: "resumable", caption: out.caption, is_ai_generated: out.aiLabel });
      const container = text(opened?.body.id);
      if (!opened?.ok || !container) throw not(reason(opened, [o.token]));
      const sent = await api.upload(text(opened.body.uri), out.bytes);
      if (!sent?.ok || sent.body.success !== true) throw not(reason(sent, [o.token]));

      const status = async () => text((await api.get(`${container}?fields=status_code,status`))?.body.status_code);
      for (;;) {
        const now = await status();
        if (now === "FINISHED") break;
        if (now === "ERROR" || now === "EXPIRED") throw not("it could not prepare the file");
        if (tools.clock() + LOOK_MS > tools.until) throw new PostError("not_posted", "Instagram was still preparing the video when time ran out. Nothing was posted.");
        await tools.sleep(LOOK_MS);
      }

      await beforePublishing(tools, "Instagram");
      const published = await api.post(`${o.userId}/media_publish`, { creation_id: container });
      const id = text(published?.body.id);
      if (!published?.ok || !id) {
        // The container itself says whether it was published, whatever became of the answer. It can take a moment to.
        for (let looks = 1; ; looks++) {
          if ((await status()) === "PUBLISHED") return { remoteId: null, url: null };
          if (refused(published)) throw not(reason(published, [o.token]));
          if (looks === 4 || tools.clock() > tools.until) break;
          await tools.sleep(5_000);
        }
        throw new PostError("unsure", "Instagram was asked to post it and gave no clear answer.");
      }
      const link = await api.get(`${id}?fields=permalink`);
      return { remoteId: id, url: text(link?.body.permalink) };
    },
  };
}
