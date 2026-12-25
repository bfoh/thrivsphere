import { WAIT, ask, beforePublishing, carried, clearNo, object, reason, sameHost, text, type Answer } from "./http";
import { PostError, type Adapter } from "./types";

/**
 * A video on the business's YouTube channel. Read from Google's own pages on 25 December 2026:
 * developers.google.com/youtube/v3/docs/videos/insert, /docs/channels/list and
 * developers.google.com/youtube/v3/guides/using_resumable_upload_protocol.
 * The words and the visibility are given first; the video exists once its last byte has arrived.
 * An upload goes to whichever channel the sign-in belongs to and cannot name one, so the channel is
 * asked for first. That needs the sign-in to allow youtube.readonly as well as youtube.upload.
 */
const TOKEN = "https://oauth2.googleapis.com/token";
const HOST = "www.googleapis.com";
const START = `https://${HOST}/upload/youtube/v3/videos?uploadType=resumable&part=snippet%2Cstatus`;

export function youtube(o: { channelId: string; clientId: string; clientSecret: string; refreshToken: string }): Adapter {
  return {
    account: o.channelId,
    async send(out, tools) {
      const { http } = tools;
      const signedIn = await ask(http, TOKEN, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: o.clientId, client_secret: o.clientSecret, refresh_token: o.refreshToken, grant_type: "refresh_token" }).toString(),
      });
      const token = text(signedIn?.body.access_token);
      const secrets = [o.clientSecret, o.refreshToken, token ?? ""];
      const not = (why: string) => new PostError("not_posted", `YouTube did not take the video: ${why}. Nothing was posted.`);
      if (signedIn?.body.error === "invalid_grant") throw new PostError("not_posted", "The sign-in to YouTube has run out, so nothing was posted. The developer needs to renew it.");
      if (!signedIn?.ok || !token) throw not(reason(signedIn, secrets));

      const size = String(out.bytes.length);
      const authorization = `Bearer ${token}`;
      const mine = await ask(http, `https://${HOST}/youtube/v3/channels?part=id&mine=true`, { method: "GET", headers: { authorization } });
      if (!mine?.ok) throw not(reason(mine, secrets));
      const channels = Array.isArray(mine.body.items) ? mine.body.items.map((item) => text(object(item).id)) : [];
      if (channels.length !== 1 || channels[0] !== o.channelId) throw new PostError("not_posted", "The sign-in to YouTube is for a different channel, so nothing was posted. The developer needs to renew it.");

      const visibility = out.visibility ?? "private";
      const started = await ask(http, `${START}&notifySubscribers=${visibility === "public"}`, {
        method: "POST",
        headers: { authorization, "content-type": "application/json; charset=UTF-8", "x-upload-content-length": size, "x-upload-content-type": "video/mp4" },
        body: JSON.stringify({
          snippet: { title: out.title, description: out.caption },
          status: { privacyStatus: visibility, selfDeclaredMadeForKids: false, containsSyntheticMedia: out.aiLabel },
        }),
      });
      const address = sameHost(started?.headers.get("location") ?? null, HOST);
      if (!started?.ok || !address) throw not(reason(started, secrets));

      await beforePublishing(tools, "YouTube");
      let answer: Answer | null = await ask(http, address, { method: "PUT", headers: { authorization, "content-type": "video/mp4" }, body: carried(out.bytes) }, WAIT.uploadMs);
      const cutOff = !answer || answer.status >= 500;
      if (cutOff) {
        // Cut off. Asking how much arrived sends no video: it answers with the video itself if all of it did.
        await tools.sleep(3_000);
        answer = await ask(http, address, { method: "PUT", headers: { authorization, "content-range": `bytes */${size}` } });
        // "Part done" with every byte named is not a clear answer: the video may be on its way.
        if (answer?.status === 308 && answer.headers.get("range") !== `bytes=0-${out.bytes.length - 1}`) throw not("the line dropped part of the way through");
      }
      const id = answer?.ok ? text(answer.body.id) : null;
      if (id) return { remoteId: id, url: `https://www.youtube.com/watch?v=${encodeURIComponent(id)}` };
      // After a cut-off, a "no" can mean only that the upload was closed, which it also is once it is done.
      if (!cutOff && clearNo(answer)) throw not(reason(answer, secrets));
      throw new PostError("unsure", "YouTube was sent the video and gave no clear answer.");
    },
  };
}
