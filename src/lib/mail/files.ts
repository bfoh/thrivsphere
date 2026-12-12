/** Attachments: what may be sent, what may be shown, and what to warn about. Shared by the browser and the server. */

/** Files are sent up in pieces, because the host accepts at most 4.5 MB in one request. */
export const PART_BYTES = 3_500_000;
/** All attachments on one email. Lark's limit is 37.5 MB once encoded, which adds about a third. */
export const MAX_TOTAL_BYTES = 25_000_000;
export const MAX_FILES = 50;

/** Programs and scripts. Never offered for preview, refused when sending, and flagged when received. */
const RISKY = new Set(
  "ade adp apk app application bat chm cmd com cpl dll dmg exe hta html htm inf ins iso jar js jse lnk mde mht mhtml msc msi msix msp mst pif pkg ps1 ps1xml psc1 reg scr sct shb svg sys vb vbe vbs vhd vxd wsc wsf wsh xhtml xll xml xsl".split(" ")
);
const ALSO_REFUSED = new Set("ade adp apk appx bat chm cmd com cpl dll dmg exe hta ins iso jar js jse lib lnk mde msc msi msix msp mst nsh pif ps1 scr sct shb sys vb vbe vbs vhd vxd wsc wsf wsh".split(" "));

export function extension(filename: string): string {
  const m = /\.([a-z0-9]{1,12})\s*$/i.exec(filename);
  return m ? m[1].toLowerCase() : "";
}
export const isRisky = (filename: string) => RISKY.has(extension(filename));

/** Types the browser may show in a tab. Everything else is downloaded. */
const PREVIEW: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", pdf: "application/pdf", txt: "text/plain; charset=utf-8" };
export const previewType = (filename: string): string | null => PREVIEW[extension(filename)] ?? null;

/** A name that is safe in a header, a path and on someone's computer. */
export function safeFilename(raw: string): string {
  const cleaned = raw
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/^\.+/, "")
    .trim();
  if (cleaned.length <= 150) return cleaned || "attachment";
  const ext = extension(cleaned);
  return ext ? `${cleaned.slice(0, 149 - ext.length)}.${ext}` : cleaned.slice(0, 150);
}

export function checkUpload(file: { name: string; size: number }, already: { bytes: number; count: number }): string | null {
  if (file.size <= 0) return `"${file.name}" is empty.`;
  if (ALSO_REFUSED.has(extension(file.name))) return `"${file.name}" is a type of file that can't be emailed.`;
  if (already.count >= MAX_FILES) return `An email can have up to ${MAX_FILES} attachments.`;
  if (already.bytes + file.size > MAX_TOTAL_BYTES) return `Attachments can be up to ${MAX_TOTAL_BYTES / 1_000_000} MB in total.`;
  return null;
}

export function formatBytes(n: number): string {
  if (n < 1000) return `${n} B`;
  if (n < 1_000_000) return `${Math.round(n / 1000)} KB`;
  return `${(n / 1_000_000).toFixed(1)} MB`;
}
