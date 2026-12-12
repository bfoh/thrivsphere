/** What may be sent in a meeting. Plain documents and pictures: nothing that runs. */
export const FILE_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  txt: "text/plain",
  csv: "text/csv",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
export const FILE_LIMIT = 10 * 1024 * 1024;
export const ACCEPT = Object.keys(FILE_TYPES).map((e) => `.${e}`).join(",");

const extension = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
export const isImage = (name: string) => FILE_TYPES[extension(name)]?.startsWith("image/") ?? false;

/** Null when it may be sent or received, otherwise why not. */
export function fileProblem(name: string, size: number | undefined): string | null {
  if (!FILE_TYPES[extension(name)]) return "That kind of file can't be shared here. PDFs, pictures, text and Office documents can.";
  if (size === undefined || size > FILE_LIMIT) return "That file is too big. The most is 10 MB.";
  if (size === 0) return "That file is empty.";
  return null;
}

/** A name safe to show and to save under: no folders, no hidden characters that reverse the ending. */
export function safeName(name: string): string {
  const clean = name.replace(/[\p{C}‎‏‪-‮⁦-⁩]/gu, "").split(/[\\/]/).pop()!.replace(/[<>:"|?*]/g, "_").trim();
  const ext = extension(clean);
  return (clean.length > 90 ? `${clean.slice(0, 90 - ext.length)}.${ext}` : clean) || "file";
}

/** The type we say it is, from its ending and our own list. Never the sender's word for it. */
export const typeFor = (name: string) => FILE_TYPES[extension(name)] ?? "application/octet-stream";

export const sizeLabel = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
