import { previewType } from "@/lib/mail/files";
import { parseId } from "@/lib/mail/requests";
import { PRIVATE_HEADERS, withMail } from "@/lib/mail/server";

export const maxDuration = 120;

/**
 * An attachment, passed through from Lark as it arrives. Only pictures, PDFs
 * and plain text may open in the browser; everything else, and anything that
 * could run, is only ever a download.
 */
export const GET = (request: Request, { params }: { params: Promise<{ mailbox: string; id: string; attachment: string }> }) =>
  withMail(request, async (mail) => {
    const { mailbox, id, attachment } = await params;
    const search = new URL(request.url).searchParams;
    const file = await mail.attachment(mailbox, parseId(decodeURIComponent(id)), parseId(decodeURIComponent(attachment)), search.get("n") ?? "");
    const shown = search.get("view") === "1" ? previewType(file.filename) : null;
    const plain = file.filename.replace(/[^\x20-\x7e]|["\\%]/g, "_");
    return new Response(file.body, {
      headers: {
        ...PRIVATE_HEADERS,
        "Content-Type": shown ?? "application/octet-stream",
        "Content-Disposition": `${shown ? "inline" : "attachment"}; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(file.filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
        "X-Content-Type-Options": "nosniff",
        ...(file.length ? { "Content-Length": file.length } : {}),
      },
    });
  });
